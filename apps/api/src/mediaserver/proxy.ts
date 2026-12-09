// Repasse de /s/* ao servidor de mídia (decisão 12 do plano): o Go confere o token e lê o disco; a API valida o caminho, confere
// o token também, passa adiante em fluxo e devolve a resposta. Nunca lê o arquivo, nunca registra a URL (o token vai nela).
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../errors.js';

/** cabeçalhos do pedido que vão ao Go; cookie e authorization nunca vão */
const FORWARD = ['range', 'if-range', 'if-none-match', 'if-modified-since', 'accept-encoding'] as const;
/** cabeçalhos da resposta do Go que voltam ao player; o resto (inclusive o que o Go um dia mandar para uso interno) fica */
const BACK = [
  'content-type', 'content-length', 'content-range', 'content-encoding', 'accept-ranges', 'etag', 'last-modified', 'cache-control', 'vary',
  'access-control-allow-origin', 'access-control-expose-headers',
] as const;
/** prazo para o Go começar a responder; o corpo segue sem prazo (o player pode pausar a leitura) */
const RESPONSE_TIMEOUT_MS = 10_000;
const agents = { 'http:': new http.Agent({ keepAlive: true }), 'https:': new https.Agent({ keepAlive: true }) };

/**
 * Caminho como chegou, sem decodificar: "/s/<token>/<caminho>", o token e cada segmento do caminho não vazios, sem começar por "."
 * (cobre "." e ".."), e só com letras, dígitos, "-", "_" e ".". Recusa "%" (o roteador decodifica, o Go também: o que passa
 * aqui é o que o Go lê), barra invertida e ":". Mais estreita que o caminhoValido do Go, que roda de novo lá.
 */
const MEDIA_PATH = /^\/s(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*){2,}$/;

const unavailable = () => new AppError('MEDIA_UNAVAILABLE', 'O servidor de vídeo está fora do ar', 503);

export function mediaProxyRoutes(app: FastifyInstance): void {
  app.get('/s/*', { config: { public: true } }, async (req, reply) => {
    const pathOnly = req.url.split('?', 1)[0]!;
    if (!MEDIA_PATH.test(pathOnly)) throw new AppError('NOT_FOUND', 'Recurso não encontrado', 404);
    const gate = app.mediaGate;
    if (!(await gate.ensureUp())) throw unavailable();
    // a API confere também (o Go confere de novo, com as revogações): token ruim nem chega ao Go; a resposta imita a dele
    const [, , token = '', ...rel] = pathOnly.split('/');
    if (gate.links.verify(token, rel.join('/')).reason !== 'ok')
      return reply.status(403).type('text/plain; charset=utf-8').header('access-control-allow-origin', '*').send('proibido\n');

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
        const timer = setTimeout(() => up.destroy(Object.assign(new Error('prazo do servidor de mídia'), { code: 'ETIMEDOUT' })), RESPONSE_TIMEOUT_MS);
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
        up.end();
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'CLIENT_CLOSED') return reply;
      gate.markDown();
      req.log.warn({ code }, 'repasse ao servidor de mídia falhou');
      throw unavailable();
    }
    for (const h of BACK) if (res.headers[h] !== undefined) reply.header(h, res.headers[h]);
    return reply.status(res.statusCode ?? 502).send(res);
  });
}
