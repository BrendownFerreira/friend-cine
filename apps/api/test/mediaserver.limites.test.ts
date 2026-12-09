// Limites do repasse de /s/*: quem tem um link não pode prender o servidor de mídia de todos (teto por sessão, teto geral,
// corte por inatividade), e o Go cheio não vira "fora do ar". Pedidos de verdade contra o app escutando e o Go de mentira.
import { connect, type Socket } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PROXY_LIMITS } from '../src/mediaserver/proxy.js';
import { linkExpiry, signToken } from '../src/mediaserver/token.js';
import { CHAVE, KEY_ID, openMediaWorld, TTL, type MediaWorld } from './mediaserver.go-de-mentira.js';

const key = { id: KEY_ID, secret: CHAVE };
const agora = () => Math.floor(Date.now() / 1000);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const padrao = { ...PROXY_LIMITS };

let w: MediaWorld;
let p: number;
let segRel: string;
/** caminho assinado para a sessão dada (a API só confere a sessão na lista de encerradas) */
const caminho = (sessao: string, arquivo: string) => `/s/${signToken(key, { expiresAt: linkExpiry(agora(), TTL), prefix: `${p}/`, session: sessao })}/${p}/${arquivo}`;
const url = (sessao: string, arquivo: string) => `${w.base}${caminho(sessao, arquivo)}`;

/** pedido que nunca lê a resposta: lê só a linha de status e deixa o resto encher os buffers */
function preso(sessao: string, arquivo = 'grande.bin'): { socket: Socket; status: Promise<string> } {
  const u = new URL(w.base);
  const socket = connect(Number(u.port), u.hostname, () => socket.write(`GET ${caminho(sessao, arquivo)} HTTP/1.1\r\nHost: x\r\n\r\n`));
  socket.on('error', () => undefined);
  const status = new Promise<string>((resolve) => {
    socket.once('readable', () => resolve(String(socket.read(12) ?? '').slice(9, 12)));
    socket.once('close', () => resolve('fechou'));
  });
  return { socket, status };
}

/** lê até o fim: 'fim' com os bytes, ou 'cortado' se o corpo quebrou */
async function ler(r: Response): Promise<{ fim: 'fim' | 'cortado'; bytes: number }> {
  const leitor = r.body!.getReader();
  let bytes = 0;
  try {
    for (let c = await leitor.read(); !c.done; c = await leitor.read()) bytes += c.value.byteLength;
    return { fim: 'fim', bytes };
  } catch {
    return { fim: 'cortado', bytes };
  }
}

/** n pedidos de lento.bin da sessão, cada um com o primeiro pedaço lido e o resto preso no Go */
async function segurar(sessao: string, n: number) {
  return Promise.all(
    Array.from({ length: n }, async () => {
      const ac = new AbortController();
      const r = await fetch(url(sessao, 'lento.bin'), { signal: ac.signal });
      expect(r.status).toBe(200);
      await r.body!.getReader().read();
      return ac;
    }),
  );
}

/** desiste dos pedidos segurados e espera o Go ver cada um fechar (a API desconta antes de fechar o lado do Go) */
async function soltar(presos: AbortController[]) {
  const antes = w.go.cutShort;
  for (const ac of presos) ac.abort();
  await vi.waitFor(() => expect(w.go.cutShort - antes).toBe(presos.length), { timeout: 3000 });
}

beforeAll(async () => {
  w = await openMediaWorld();
  p = w.playableId;
  segRel = `${w.sourceId}/video/seg-00000.m4s`;
});
afterAll(async () => w?.close());
afterEach(() => {
  Object.assign(PROXY_LIMITS, padrao);
  w.go.maxConn = Infinity;
  w.go.keys = [KEY_ID];
});

describe('token antes de tudo', () => {
  it('sem token válido nada é tocado: com o Go fora, mil pedidos dão 403 e nenhum chega ao controle', async () => {
    w.go.keys = []; // a saúde passa a recusar a chave: o portão sai de up
    expect(await w.app.mediaGate.check()).toBe('key_mismatch');
    const antes = w.go.requests.length;
    for (let lote = 0; lote < 20; lote++) {
      const st = await Promise.all(Array.from({ length: 50 }, (_, i) => fetch(`${w.base}/s/lixo${lote * 50 + i}.x/${p}/a.m4s`).then((r) => r.status)));
      expect(new Set(st)).toEqual(new Set([403]));
    }
    expect(w.go.requests.length).toBe(antes);
    // o par: com token bom, o portão fora vai ao controle conferir e responde 503
    expect((await fetch(url('a', segRel))).status).toBe(503);
    expect(w.go.requests.slice(antes).map((r) => r.path)).toContain('/controle/saude');
    w.go.keys = [KEY_ID];
    expect(await w.app.mediaGate.check()).toBe('up');
  }, 60_000);
});

describe('teto por sessão', () => {
  it('a 17ª ao mesmo tempo da mesma sessão recebe 429 com Retry-After, sem ir ao Go; outra sessão continua', async () => {
    const presos = await segurar('s1', 16);
    const antes = w.go.requests.length;
    const r = await fetch(url('s1', segRel));
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('1');
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('TOO_MANY_REQUESTS');
    expect(w.go.requests.length).toBe(antes);
    expect((await fetch(url('s2', segRel))).status).toBe(200);
    await soltar(presos);
    expect((await fetch(url('s1', segRel))).status).toBe(200);
  });

  it('o contador desce em todo fim: mil pedidos que acabam de todo jeito, e depois 16 ao mesmo tempo passam e a 17ª não', async () => {
    const tipos = [
      // desiste no meio do corpo
      async () => {
        const ac = new AbortController();
        const r = await fetch(url('vaza', 'lento.bin'), { signal: ac.signal });
        if (r.status === 200) await r.body!.getReader().read();
        ac.abort();
      },
      // desiste antes de o Go responder (ou antes de a API atender)
      async () => {
        const ac = new AbortController();
        const pedido = fetch(url('vaza', 'parado.bin'), { signal: ac.signal }).catch(() => undefined);
        await esperar(15);
        ac.abort();
        await pedido;
      },
      // sucesso
      async () => void (await (await fetch(url('vaza', segRel))).arrayBuffer()),
      // erro do Go
      async () => void (await (await fetch(url('vaza', 'nao-existe.m4s'))).arrayBuffer()),
    ];
    for (let i = 0; i < 1000; i += 8) await Promise.all(Array.from({ length: 8 }, (_, j) => tipos[(i + j) % tipos.length]!()));
    // erro de conexão: o Go fecha toda conexão nova
    w.go.maxConn = 0;
    w.go.closeIdle();
    for (let i = 0; i < 20; i++) await (await fetch(url('vaza', segRel))).arrayBuffer();
    w.go.maxConn = Infinity;

    await esperar(500); // os últimos fechamentos chegam à API; um contador vazado não volta nunca
    const presos = await segurar('vaza', 16);
    expect((await fetch(url('vaza', segRel))).status).toBe(429);
    await soltar(presos);
  }, 60_000);
});

describe('teto geral e Go cheio', () => {
  it('acima do teto geral a API recusa com 503 próprio, sem ir ao Go, e o portão continua up', async () => {
    PROXY_LIMITS.inFlight = 3;
    const presos = [...(await segurar('g1', 1)), ...(await segurar('g2', 1)), ...(await segurar('g3', 1))];
    const antes = w.go.requests.length;
    const r = await fetch(url('g4', segRel));
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('MEDIA_UNAVAILABLE');
    expect(w.go.requests.length).toBe(antes);
    expect(w.app.mediaGate.state).toBe('up');
    await soltar(presos);
    expect((await fetch(url('g4', segRel))).status).toBe(200);
  });

  it('o Go que fecha a conexão por estar cheio dá 503 a esse pedido, mas não marca o portão fora do ar', async () => {
    w.go.maxConn = 0;
    w.go.closeIdle();
    await esperar(50);
    const r = await fetch(url('c1', segRel));
    expect(r.status).toBe(503);
    expect(w.app.mediaGate.state).toBe('up');
    w.go.maxConn = Infinity;
    expect((await fetch(url('c1', segRel))).status).toBe(200);
    // o par: Go que não escuta (conexão recusada) marca fora
    await w.go.stop();
    await esperar(50); // o agente da API vê as conexões livres fechadas (reusar uma delas dá ECONNRESET, que não é "fora")
    try {
      expect((await fetch(url('c1', segRel))).status).toBe(503);
      expect(w.app.mediaGate.state).toBe('down');
    } finally {
      await w.go.start();
    }
    expect(await w.app.mediaGate.check()).toBe('up');
  });
});

describe('corte por inatividade', () => {
  it('Go parado no meio do corpo por mais que o prazo: a API corta os dois lados', async () => {
    PROXY_LIMITS.idleMs = 500;
    w.go.aborted = false;
    const r = await fetch(url('i1', 'lento.bin'));
    const fim = await Promise.race([ler(r), esperar(4000).then(() => ({ fim: 'preso' as const, bytes: 0 }))]);
    expect(fim.fim).toBe('cortado');
    await vi.waitFor(() => expect(w.go.aborted).toBe(true), { timeout: 2000 });
  });

  it('cliente que não lê por mais que o prazo: a API corta e o contador da sessão desce', async () => {
    PROXY_LIMITS.idleMs = 500;
    const antes = w.go.cutShort;
    const presos = Array.from({ length: 16 }, () => preso('i2'));
    expect(new Set(await Promise.all(presos.map((x) => x.status)))).toEqual(new Set(['200']));
    expect((await fetch(url('i2', segRel))).status).toBe(429);
    await vi.waitFor(() => expect(w.go.cutShort - antes).toBe(16), { timeout: 4000 });
    expect((await fetch(url('i2', segRel))).status).toBe(200);
    for (const x of presos) x.socket.destroy();
  });

  it('download lento mas vivo, mais longo que o prazo no total, chega inteiro', async () => {
    PROXY_LIMITS.idleMs = 500;
    const antes = w.go.cutShort;
    const r = await fetch(url('i3', 'gotejando.bin'));
    expect(r.status).toBe(200);
    expect(await ler(r)).toEqual({ fim: 'fim', bytes: 25 });
    expect(w.go.cutShort).toBe(antes);
  });
});

describe('o cenário do achado: uma sessão prende conexões até o limite do Go', () => {
  it('conexões presas de uma sessão: ela recebe 429, outra sessão continua tocando e o portão continua up', async () => {
    w.go.maxConn = 20; // como o MEDIA_MAX_CONN_POR_IP: todos os repasses chegam de 127.0.0.1
    const presos = Array.from({ length: 40 }, () => preso('mau'));
    const st = await Promise.all(presos.map((x) => x.status));
    expect(st.filter((s) => s === '200').length).toBe(16);
    expect(st.filter((s) => s === '429').length).toBe(24);
    const r = await fetch(url('bom', segRel));
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(w.segment)).toBe(true);
    expect(w.app.mediaGate.state).toBe('up');
    for (const x of presos) x.socket.destroy();
  });
});
