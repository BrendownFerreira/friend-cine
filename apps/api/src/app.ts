import { readFile } from 'node:fs/promises';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { GB } from '@friend-cine/shared';
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import type { Server as SocketServer } from 'socket.io';
import type { Db } from './db/index.js';
import { accountRoutes } from './admin/accounts.js';
import { inviteRoutes } from './admin/invites.js';
import { sessionRoutes } from './admin/sessions.js';
import { settingRoutes } from './admin/settings.js';
import { installGuard, isBackendPath } from './auth/guard.js';
import { meRoutes } from './auth/me.js';
import { progressRoutes } from './progress/routes.js';
import { authRoutes } from './auth/routes.js';
import { errorHandler } from './errors.js';
import { createMailer, type Mailer } from './mail/index.js';
import { createDiskGate, type DiskGate } from './disk/gate.js';
import { diskRoutes } from './routes/disk.js';
import { healthRoutes } from './routes/health.js';
import { metricsRoutes } from './routes/metrics.js';
import type { MediaConfig } from './mediaserver/config.js';
import { createMediaGate, type MediaGate } from './mediaserver/gate.js';
import { redactMediaToken } from './mediaserver/links.js';
import { mediaProxyRoutes } from './mediaserver/proxy.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    db: Db;
    /** preenchido por attachSocket */
    io: SocketServer | null;
    disk: DiskGate;
    /** envio de e-mail; nulo sem MAIL_DRIVER */
    mailer: Mailer | null;
    /** saúde do servidor de mídia e os links assinados */
    mediaGate: MediaGate;
  }
}

export interface BuildAppOptions {
  config: Config;
  db: Db;
  /** pasta do SPA compilado; sem ela só a API responde */
  webDir?: string;
  /** codificador de hardware em uso (health); null = CPU ou ainda não detectado */
  hwEncoder?: () => string | null;
  /** para testes: troca a leitura do disco (statfs) */
  diskStatfs?: Parameters<typeof createDiskGate>[0]['statfs'];
  /** envio de e-mail; omitido, o do MAIL_DRIVER (createMailer) */
  mailer?: Mailer | null;
  /** só para testes: para onde vão as linhas do log */
  logStream?: { write(msg: string): void };
  /** servidor de mídia (loadMediaConfig); omitido ou nulo: os links saem, mas todo vídeo responde 503 */
  media?: MediaConfig | null;
}

export async function buildApp({ config, db, webDir, hwEncoder, diskStatfs, mailer, logStream, media }: BuildAppOptions): Promise<FastifyInstance> {
  // antes do Fastify: MAIL_DRIVER desconhecido recusa a subida
  const mail = mailer === undefined ? createMailer(config) : mailer;
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // o serializador padrão do Fastify, com o token do link de vídeo trocado por *** na URL
      serializers: {
        req: (req) => ({ method: req.method, url: redactMediaToken(req.url), host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort }),
      },
      ...(logStream ? { stream: logStream } : {}),
    },
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.decorate('config', config);
  app.decorate('db', db);
  app.decorate('io', null);
  app.decorate('mailer', mail);
  app.decorate('disk', createDiskGate({ dataDir: config.DATA_DIR, reserveBytes: config.DISK_RESERVE_GB * GB, statfs: diskStatfs }));
  const gate = createMediaGate({ config: media ?? null, db, mediaDir: path.join(config.DATA_DIR, 'media'), log: app.log });
  app.decorate('mediaGate', gate);
  // a primeira conferência segura a subida (no máximo o prazo do controle): a saúde já sai certa
  app.addHook('onReady', async () => {
    gate.start();
    await gate.check();
  });
  app.addHook('onClose', async () => gate.stop());
  // preClose: o server.close() do Fastify espera os websockets abertos, então o Socket.io cai antes dele.
  // io.close() também fecha o servidor HTTP; o Fastify o fecha em seguida sem problema
  app.addHook('preClose', async () => {
    app.io?.disconnectSockets(true);
    await app.io?.close();
  });

  // a guarda antes de qualquer rota: /api/docs e os arquivos do site também passam por ela
  installGuard(app);

  // só o quadro do YouTube sem cookies; uma diretiva só não restringe script, estilo nem imagem; antes do swagger, que copia os hooks ao ser registrado
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Content-Security-Policy', 'frame-src https://www.youtube-nocookie.com');
  });

  await app.register(swagger, {
    openapi: { info: { title: 'Friend Cine', version: '3.0.0' } },
    transform: jsonSchemaTransform,
  });
  // /api/docs atrás de server.read: toda rota que o swagger-ui registra (página, json, yaml, estáticos) recebe a permissão
  await app.register(async (docs) => {
    docs.addHook('onRoute', (route) => {
      route.config = { ...route.config, permission: 'server.read' };
    });
    await docs.register(swaggerUi, { routePrefix: '/api/docs' });
  });

  // O crawler recebe as metas antes de executar JavaScript. Nenhuma consulta entra na prévia.
  const index = webDir ? await readFile(path.join(webDir, 'index.html'), 'utf8') : undefined;
  const origin = config.PUBLIC_URL;
  const previews = {
    padrao: { title: 'Friend Cine', description: 'Filmes e séries para assistir sozinho ou em sala com os amigos.' },
    convite: { title: 'Convite · Friend Cine', description: 'Você foi convidado para o Friend Cine.' },
    sala: { title: 'Sessão em sala · Friend Cine', description: 'Tem sessão começando. Entre na sala.' },
  } as const;
  const renderIndex = (pathname: string) => {
    const roomPath = /^\/sala\/[0-9a-f]+\/?$/i.test(pathname) ? pathname.replace(/\/$/, '') : '/salas';
    const key = /^\/convite\/?$/.test(pathname) ? 'convite' : pathname.startsWith('/sala/') ? 'sala' : 'padrao';
    const { title, description } = previews[key];
    const canonical = key === 'sala' ? roomPath : key === 'convite' ? '/convite' : '/';
    const twitterCard = origin ? 'summary_large_image' : 'summary';
    const imageTags = origin ? [
      `<meta property="og:url" content="${origin}${canonical}" />`,
      `<meta property="og:image" content="${origin}/marca/og-${key}.png" />`,
    ].join('\n    ') : '';
    return index!
      .replace(/(<meta name="twitter:card" content=")[^"]*/, `$1${twitterCard}`)
      .replace(/(<meta property="og:title" content=")[^"]*/, `$1${title}`)
      .replace(/(<meta property="og:description" content=")[^"]*/, `$1${description}`)
      .replace(/<!-- friend-cine:og:start -->([\s\S]*?)<!-- friend-cine:og:end -->/, (_block, image: string) =>
        origin ? image
          .replace('<!-- friend-cine:og:urls -->', imageTags)
          .replace('<!-- friend-cine:og:alt -->', `<meta property="og:image:alt" content="${description}" />`)
          .trim() : '');
  };

  // O static continua servindo os outros arquivos e recusando caminhos fora da raiz.
  if (webDir) {
    await app.register(fastifyStatic, { root: webDir });
    app.get('/', (_req, reply) => reply.type('text/html; charset=utf-8').send(renderIndex('/')));
    app.get('/index.html', (_req, reply) => reply.type('text/html; charset=utf-8').send(renderIndex('/')));
  }

  app.setNotFoundHandler((req, reply) => {
    const spaPath = req.method === 'GET' && !isBackendPath(req.url);
    if (index !== undefined && spaPath) {
      return reply.type('text/html; charset=utf-8').send(renderIndex(req.url.split('?', 1)[0] ?? '/'));
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Recurso não encontrado' } });
  });

  authRoutes(app);
  meRoutes(app);
  progressRoutes(app);
  accountRoutes(app);
  inviteRoutes(app);
  sessionRoutes(app);
  settingRoutes(app);
  healthRoutes(app, config, hwEncoder);
  metricsRoutes(app, config, hwEncoder);
  diskRoutes(app);
  mediaProxyRoutes(app);
  return app;
}
