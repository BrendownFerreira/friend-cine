// Repasse de /s/* ao servidor de mídia (decisão 12 do plano): o Go confere o token e lê o disco; a API valida o caminho, confere
// o token também, passa adiante em fluxo e devolve a resposta. Nunca lê o arquivo, nunca registra a URL (o token vai nela).
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { pipeline, Transform } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../errors.js';

/** cabeçalhos do pedido que vão ao Go; cookie e authorization nunca vão */
const FORWARD = ['range', 'if-range', 'if-none-match', 'if-modified-since', 'accept-encoding'] as const;
/** cabeçalhos da resposta do Go que voltam ao player; o resto (inclusive o que o Go um dia mandar para uso interno) fica */
const BACK = [
  'content-type', 'content-length', 'content-range', 'content-encoding', 'accept-ranges', 'etag', 'last-modified', 'cache-control', 'vary',
  'access-control-allow-origin', 'access-control-expose-headers',
] as const;
/**
 * Limites do repasse; um objeto (e não constantes soltas) só para os testes os encolherem. Todo repasse chega ao Go de
 * 127.0.0.1, então o MEDIA_MAX_CONN_POR_IP dele (256 de fábrica, 4096 no modelo) é um teto geral: sem estes, uma sessão
 * que abre conexões e não lê enche o Go e derruba o vídeo de todos.
 */
export const PROXY_LIMITS = {
  /** prazo para o Go começar a responder */
  responseMs: 10_000,
  /** repasses ao mesmo tempo por sessão: o hls.js pede vídeo, áudio, legenda e miniaturas juntos (uns 4 a 6), e duas abas cabem com folga */
  perSession: 16,
  /**
   * repasses ao mesmo tempo por conta, somadas as sessões dela: uma pessoa em dois aparelhos, cada um no teto da sessão. Sem
   * ele, uma conta só abre sessões até encher o total. Limite conhecido: 7 contas em conluio (7 × 32 = 224) ainda enchem os 200
   */
  perAccount: 32,
  /** repasses ao mesmo tempo no total: abaixo até do limite de fábrica do Go, para a API recusar antes de ele encher */
  inFlight: 200,
  /**
   * Vazão mínima: o repasse que, numa janela, passa menos que o piso sem ter terminado cai dos dois lados e libera a vaga (a
   * primeira janela é a carência). 16 KiB em 30 s são uns 4,4 kbit/s por pedido: um 3G ruim (uns 100 kbit/s) dividido pelos 6
   * pedidos de um player dá uns 16 kbit/s, e até um GPRS (uns 40 kbit/s) dá uns 6,7; vídeo pausado não deixa pedido aberto
   * (o hls.js para de pedir) e lista ou legenda termina antes da janela. Cobre o Go parado, o cliente que não lê (pela
   * contrapressão) e quem puxa um byte de vez em quando para segurar a vaga.
   */
  windowMs: 30_000,
  minBytes: 16 * 1024,
};
/** só quem nem conectou diz "fora do ar" (além da saúde); o Go cheio aceita e fecha a conexão, e isso não derruba todos */
const CONNECT_FAILED = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN']);
const agents = { 'http:': new http.Agent({ keepAlive: true }), 'https:': new https.Agent({ keepAlive: true }) };

/**
 * Caminho como chegou, sem decodificar: "/s/<token>/<caminho>", o token e cada segmento do caminho não vazios, sem começar por "."
 * (cobre "." e ".."), e só com letras, dígitos, "-", "_" e ".". Recusa "%" (o roteador decodifica, o Go também: o que passa
 * aqui é o que o Go lê), barra invertida e ":". Mais estreita que o caminhoValido do Go, que roda de novo lá.
 */
const MEDIA_PATH = /^\/s(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*){2,}$/;

const unavailable = () => new AppError('MEDIA_UNAVAILABLE', 'O servidor de vídeo está fora do ar', 503);
const bump = <K>(m: Map<K, number>, k: K, by: number) => {
  const n = (m.get(k) ?? 0) + by;
  if (n > 0) m.set(k, n);
  else m.delete(k);
};

export function mediaProxyRoutes(app: FastifyInstance): void {
  /** repasses em voo: por sessão (a do token), por conta (a da sessão) e no total */
  const bySession = new Map<string, number>();
  const byAccount = new Map<number, number>();
  let inFlight = 0;

  app.get('/s/*', { config: { public: true } }, async (req, reply) => {
    const pathOnly = req.url.split('?', 1)[0]!;
    if (!MEDIA_PATH.test(pathOnly)) throw new AppError('NOT_FOUND', 'Recurso não encontrado', 404);
    const gate = app.mediaGate;
    if (!gate.config) throw unavailable();
    // a API confere também (o Go confere de novo, com as revogações): token ruim nem chega ao Go nem ao controle; a resposta imita a dele
    const [, , token = '', ...rel] = pathOnly.split('/');
    const forbidden = () => reply.status(403).type('text/plain; charset=utf-8').header('access-control-allow-origin', '*').send('proibido\n');
    const checked = gate.links.verify(token, rel.join('/'));
    if (checked.reason !== 'ok') return forbidden();
    const session = checked.session;
    const account = await gate.accountOf(session);
    if (account === null) return forbidden();

    if ((bySession.get(session) ?? 0) >= PROXY_LIMITS.perSession || (byAccount.get(account) ?? 0) >= PROXY_LIMITS.perAccount) {
      reply.header('retry-after', '1');
      throw new AppError('TOO_MANY_REQUESTS', 'Pedidos de vídeo demais ao mesmo tempo. Tente de novo em 1 s.', 429);
    }
    if (inFlight >= PROXY_LIMITS.inFlight) {
      reply.header('retry-after', '5');
      throw new AppError('MEDIA_UNAVAILABLE', 'O servidor de vídeo está ocupado', 503);
    }
    // conta antes de qualquer espera e desconta uma vez, quando a resposta fecha por qualquer motivo (fim, erro, desistência, corte)
    bump(bySession, session, 1);
    bump(byAccount, account, 1);
    inFlight++;
    let freed = false;
    const free = () => {
      if (freed) return;
      freed = true;
      inFlight--;
      bump(bySession, session, -1);
      bump(byAccount, account, -1);
    };
    reply.raw.once('close', free);
    if (reply.raw.destroyed) free(); // fechou antes de o handler rodar: o 'close' já passou

    if (!(await gate.ensureUp())) throw unavailable();

    const target = new URL(gate.config!.url);
    const headers: Record<string, string | string[]> = {};
    for (const h of FORWARD) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
    let res: IncomingMessage;
    try {
      res = await new Promise<IncomingMessage>((resolve, reject) => {
        const up = (target.protocol === 'https:' ? https : http).request({
          protocol: target.protocol, hostname: target.hostname, port: target.port, method: req.method,
          path: target.pathname.replace(/\/+$/, '') + pathOnly, headers, agent: agents[target.protocol as 'http:' | 'https:'],
        });
        const timer = setTimeout(() => up.destroy(Object.assign(new Error('prazo do servidor de mídia'), { code: 'ETIMEDOUT' })), PROXY_LIMITS.responseMs);
        // o cliente desistiu antes de o Go responder; depois disso o Fastify destrói o fluxo (e o pedido ao Go) sozinho
        const onClientClose = () => up.destroy(Object.assign(new Error('cliente desistiu'), { code: 'CLIENT_CLOSED' }));
        reply.raw.once('close', onClientClose);
        up.once('response', (r) => {
          clearTimeout(timer);
          reply.raw.off('close', onClientClose);
          resolve(r);
        });
        up.once('error', (err) => {
          clearTimeout(timer);
          reply.raw.off('close', onClientClose);
          reject(err);
        });
        if (reply.raw.destroyed) onClientClose(); // fechou durante a espera do portão
        up.end();
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'CLIENT_CLOSED') return reply;
      if (code && CONNECT_FAILED.has(code)) gate.markDown();
      req.log.warn({ code }, 'repasse ao servidor de mídia falhou');
      throw unavailable();
    }
    for (const h of BACK) if (res.headers[h] !== undefined) reply.header(h, res.headers[h]);
    // vazão mínima por janela; cliente que não lê para de puxar (contrapressão) e a janela fecha abaixo do piso
    let moved = 0;
    const floor = setInterval(() => {
      if (moved < PROXY_LIMITS.minBytes) reply.raw.destroy();
      moved = 0;
    }, PROXY_LIMITS.windowMs);
    reply.raw.once('close', () => clearInterval(floor));
    const body = new Transform({
      transform(chunk: Buffer, _enc, done) {
        moved += chunk.length;
        done(null, chunk);
      },
    });
    pipeline(res, body, () => undefined); // erro ou corte de um lado destrói o outro; quem responde ao cliente é o Fastify
    return reply.status(res.statusCode ?? 502).send(body);
  });
}
