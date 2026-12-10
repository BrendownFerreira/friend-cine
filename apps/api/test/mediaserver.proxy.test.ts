// Repasse de /s/* ao servidor de mídia: app escutando em porta 0 e pedidos de verdade, para fluxo, cancelamento e
// caminhos que o fetch normalizaria (esses vão por node:http, como chegam).
import { request, type IncomingHttpHeaders } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { linkExpiry, signToken } from '../src/mediaserver/token.js';
import { accountSession } from './auth.helpers.js';
import { CHAVE, KEY_ID, openMediaWorld, SEGREDO_CONTROLE, TTL, type MediaWorld } from './mediaserver.go-de-mentira.js';

const key = { id: KEY_ID, secret: CHAVE };
const agora = () => Math.floor(Date.now() / 1000);
const tokenDe = (url: string) => /\/s\/([^/]+)\//.exec(url)![1]!;

/** pedido cru: o caminho vai exatamente como escrito */
function raw(base: string, path: string, o: { method?: string; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const u = new URL(base);
    const req = request({ host: u.hostname, port: u.port, path, method: o.method ?? 'GET', headers: o.headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function linkOf(w: MediaWorld) {
  const d = (await w.app.inject({ url: `/api/v1/playables/${w.playableId}`, headers: w.session.headers })).json();
  return { K: tokenDe(d.sources[0].thumbsUrl), masterUrl: d.sources[0].masterUrl as string };
}

let w: MediaWorld;
let p: number;
let K: string;
let seg: string;
let segRel: string;

beforeAll(async () => {
  w = await openMediaWorld();
  p = w.playableId;
  ({ K } = await linkOf(w));
  segRel = `${p}/${w.sourceId}/video/seg-00000.m4s`;
  seg = `${w.base}/s/${K}/${segRel}`;
});
afterAll(async () => w?.close());

describe('repasse de /s/* ao servidor de mídia', () => {
  it('pedido inteiro: 200 com os bytes do arquivo', async () => {
    const r = await fetch(seg);
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(w.segment)).toBe(true);
  });

  it('Range atravessa: 206 com Content-Range, Accept-Ranges, ETag e Cache-Control do Go', async () => {
    const tamanho = w.segment.length;
    const r = await fetch(seg, { headers: { range: 'bytes=0-99' } });
    expect(r.status).toBe(206);
    expect([r.headers.get('content-range'), r.headers.get('accept-ranges'), r.headers.get('etag'), r.headers.get('cache-control')]).toEqual([
      `bytes 0-99/${tamanho}`, 'bytes', '"mentira"', 'public, max-age=86400',
    ]);
    expect(Buffer.from(await r.arrayBuffer()).equals(w.segment.subarray(0, 100))).toBe(true);
    expect(w.go.requests.at(-1)!.headers.range).toBe('bytes=0-99');
  });

  it('HEAD atravessa sem corpo e com o tamanho do arquivo', async () => {
    const r = await raw(w.base, `/s/${K}/${segRel}`, { method: 'HEAD' });
    expect(r.status).toBe(200);
    expect(r.headers['content-length']).toBe(String(w.segment.length));
    expect(r.body.length).toBe(0);
    expect(w.go.requests.at(-1)!.method).toBe('HEAD');
  });

  it('If-None-Match vai ao Go e o 304 volta', async () => {
    const r = await fetch(seg, { headers: { 'if-none-match': '"mentira"' } });
    expect(r.status).toBe(304);
    expect(w.go.requests.at(-1)!.headers['if-none-match']).toBe('"mentira"');
  });

  it('cookie, authorization e o resto não vão ao Go; cabeçalho interno do Go não volta', async () => {
    const r = await raw(w.base, `/s/${K}/${segRel}`, {
      headers: { cookie: w.session.cookie, authorization: 'Bearer ficticio', 'x-forwarded-for': '10.0.0.9', 'accept-encoding': 'gzip', 'if-modified-since': 'Wed, 01 Jan 2025 00:00:00 GMT' },
    });
    expect(r.status).toBe(200);
    const h = w.go.requests.at(-1)!.headers;
    expect([h.cookie, h.authorization, h['x-forwarded-for']]).toEqual([undefined, undefined, undefined]);
    expect([h['accept-encoding'], h['if-modified-since']]).toEqual(['gzip', 'Wed, 01 Jan 2025 00:00:00 GMT']);
    expect(r.headers['x-interno-de-mentira']).toBeUndefined();
    expect(r.headers['access-control-allow-origin']).toBe('*');
  });

  it('corpo em fluxo: o primeiro pedaço chega antes de o Go terminar', async () => {
    const r = await fetch(`${w.base}/s/${K}/${p}/lento.bin`);
    const leitor = r.body!.getReader();
    expect((await leitor.read()).value!.byteLength).toBeGreaterThan(0);
    expect(w.go.finished).toBe(false); // o Go ainda segura o resto
    w.go.release();
    let total = 0;
    for (let c = await leitor.read(); !c.done; c = await leitor.read()) total += c.value.byteLength;
    expect(total).toBeGreaterThan(0);
    expect(w.go.finished).toBe(true);
  });

  it('o cliente que desiste derruba o pedido ao Go', async () => {
    w.go.aborted = false;
    const ac = new AbortController();
    const r = await fetch(`${w.base}/s/${K}/${p}/lento.bin`, { signal: ac.signal });
    await r.body!.getReader().read();
    ac.abort();
    await vi.waitFor(() => expect(w.go.aborted).toBe(true), { timeout: 2000 });
  });

  it('token vencido, adulterado, de outro caminho ou revogado no Go: 403 como veio, sem byte do arquivo', async () => {
    const vencido = signToken(key, { expiresAt: agora() - 1, prefix: `${p}/`, session: String(w.session.sessionId) });
    const [carga, assin] = K.split('.') as [string, string];
    const adulterado = `${carga}.${assin[0] === 'A' ? 'B' : 'A'}${assin.slice(1)}`;
    const outroVideo = signToken(key, { expiresAt: linkExpiry(agora(), TTL), prefix: `${p + 1}/`, session: String(w.session.sessionId) });
    // uma sessão de verdade (a API recusa a que o banco não conhece), revogada só no Go
    const { accountId } = await accountSession(w.app, w.db);
    const { id } = await w.db.session.findFirstOrThrow({ where: { accountId }, select: { id: true } });
    const revogado = signToken(key, { expiresAt: linkExpiry(agora(), TTL), prefix: `${p}/`, session: String(id) });
    w.go.revoked.set(String(id), agora() + 3600);
    for (const t of [vencido, adulterado, outroVideo, revogado]) {
      const r = await fetch(`${w.base}/s/${t}/${segRel}`);
      expect([r.status, await r.text()]).toEqual([403, 'proibido\n']);
    }
  });

  it('a API confere o token antes do repasse: com um Go que aceita qualquer um, token ruim dá 403 e não chega ao Go', async () => {
    const [carga, assin] = K.split('.') as [string, string];
    const adulterado = `${carga}.${assin[0] === 'A' ? 'B' : 'A'}${assin.slice(1)}`;
    const outroVideo = signToken(key, { expiresAt: linkExpiry(agora(), TTL), prefix: `${p + 1}/`, session: String(w.session.sessionId) });
    const vencido = signToken(key, { expiresAt: agora() - 1, prefix: `${p}/`, session: String(w.session.sessionId) });
    w.go.acceptAnyToken = true;
    try {
      const antes = w.go.requests.length;
      for (const t of [adulterado, outroVideo, vencido, 'x']) {
        const r = await fetch(`${w.base}/s/${t}/${segRel}`);
        expect([r.status, await r.text()], t).toEqual([403, 'proibido\n']);
      }
      expect(w.go.requests.length).toBe(antes);
      // o par: o token bom chega ao Go
      expect((await fetch(seg)).status).toBe(200);
      expect(w.go.requests.length).toBe(antes + 1);
    } finally {
      w.go.acceptAnyToken = false;
    }
  });

  it('caminho validado antes do repasse: travessia, codificação, barra invertida e o roteador decodificando', async () => {
    const ruins = [
      `/s/${K}/${p}/../${p + 1}/x`,
      `/s/${K}/${p}/%2e%2e/${p + 1}/x`,
      `/s/${K}/${p}/%2E%2E/x`,
      `/s/${K}/${p}/..%2f..%2fsegredo.txt`,
      `/s/${K}/${p}/%252e%252e/x`,
      `/s/${K}/${p}\\..\\x`,
      `/s/${K}/${p}/${w.sourceId}/video/seg-0000%30.m4s`, // %30 é "0": o nome decodificado existe
      `/%73/${K}/${segRel}`, // o roteador decodifica %73 para "s" e casa /s/*
      `/s/${K}/${p}//x`,
      `/s/${K}/${p}/.oculto`,
      `/s/${K}/${p}/a:b`,
      `/s/${K}/`,
      `/s/${K}`,
      `/s/%2e%2e/${segRel}`,
    ];
    const antes = w.go.requests.length;
    for (const path of ruins) {
      const r = await raw(w.base, path);
      expect(r.status, path).not.toBe(200);
      expect(r.status, path).toBeLessThan(500);
      expect(r.body.includes(w.segment.subarray(0, 64)), path).toBe(false);
    }
    expect(w.go.requests.slice(antes).map((r) => r.path)).toEqual([]);
    // o par: o mesmo pedido bem escrito chega ao Go e responde
    expect((await raw(w.base, `/s/${K}/${segRel}`)).status).toBe(200);
    expect(w.go.requests.length).toBe(antes + 1);
  });

  it('a consulta não vai ao Go', async () => {
    expect((await fetch(`${seg}?x=1`)).status).toBe(200);
    expect(w.go.requests.at(-1)!.path).toBe(`/s/${K}/${segRel}`);
  });

  it('/media deixou de existir: um arquivo que existe na pasta dá 404 e o corpo não é ele', async () => {
    const r = await w.app.inject(`/media/${segRel}`);
    expect(r.statusCode).toBe(404);
    expect(r.rawPayload.equals(w.segment)).toBe(false);
    expect((await w.app.inject({ url: `/media/${segRel}`, headers: w.session.headers })).statusCode).toBe(404);
  });

  it('Go fora: 503 MEDIA_UNAVAILABLE, sem tentar o disco, mesmo com o arquivo na pasta da API', async () => {
    await w.go.stop();
    try {
      const r = await fetch(seg);
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: { code: 'MEDIA_UNAVAILABLE', message: 'O servidor de vídeo está fora do ar' } });
    } finally {
      await w.go.start();
    }
  });
});

describe('sem configuração de mídia', () => {
  let s: MediaWorld;
  beforeAll(async () => {
    s = await openMediaWorld({ media: () => null });
  });
  afterAll(async () => s?.close());

  it('sem configuração de mídia: 503 e nenhum pedido sai', async () => {
    const { K: k, masterUrl } = await linkOf(s);
    expect(masterUrl).toMatch(/\?t=/); // masterUrl continua dizendo "há versão pronta"
    for (const u of [`/s/x/${s.playableId}/a.m4s`, `/s/${k}/${s.playableId}/${s.sourceId}/video/seg-00000.m4s`]) {
      const r = await fetch(`${s.base}${u}`);
      expect(r.status).toBe(503);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe('MEDIA_UNAVAILABLE');
    }
    expect((await s.app.inject(masterUrl)).statusCode).toBe(503);
    expect(s.go.requests).toEqual([]);
    expect(s.app.mediaGate.state).toBe('unconfigured');
  });
});

describe('log', () => {
  const linhas: string[] = [];
  let l: MediaWorld;
  beforeAll(async () => {
    l = await openMediaWorld({ logStream: { write: (m) => void linhas.push(m) } });
  });
  afterAll(async () => l?.close());

  it('token e segredos fora do log e das respostas de erro', async () => {
    const { K: k, masterUrl } = await linkOf(l);
    const [carga, assin] = k.split('.') as [string, string];
    const adulterado = `${carga}.${assin[0] === 'A' ? 'B' : 'A'}${assin.slice(1)}`;
    const segL = `/s/${k}/${l.playableId}/${l.sourceId}/video/seg-00000.m4s`;
    const corpos: string[] = [];

    expect((await fetch(`${l.base}${segL}`)).status).toBe(200);
    // um abortado no meio
    const ac = new AbortController();
    const r = await fetch(`${l.base}/s/${k}/${l.playableId}/lento.bin`, { signal: ac.signal });
    await r.body!.getReader().read();
    ac.abort();
    await vi.waitFor(() => expect(l.go.aborted).toBe(true), { timeout: 2000 });
    expect((await l.app.inject(masterUrl)).statusCode).toBe(200);
    const ruim = await l.app.inject(`/api/v1/playables/${l.playableId}/master.m3u8?t=${adulterado}`);
    expect(ruim.statusCode).toBe(403);
    corpos.push(ruim.body);
    const codificado = await raw(l.base, `/%73/${k}/${l.playableId}/a.m4s`);
    corpos.push(codificado.body.toString('utf8'));
    await l.go.stop();
    const fora = await fetch(`${l.base}${segL}`);
    expect(fora.status).toBe(503);
    corpos.push(await fora.text());
    await l.go.start();

    const tudo = linhas.join('\n') + corpos.join('\n');
    for (const segredo of [k, adulterado, assin, CHAVE, SEGREDO_CONTROLE]) expect(tudo).not.toContain(segredo);
    expect(linhas.join('\n')).toContain('/s/***/'); // a troca aconteceu
    expect(linhas.join('\n')).toContain('master.m3u8?t=***');
  });
});
