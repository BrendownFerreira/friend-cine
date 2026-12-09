// Limites do repasse de /s/*: quem tem um link não pode prender o servidor de mídia de todos (teto por sessão, por conta,
// teto geral, vazão mínima), e o Go cheio não vira "fora do ar". Pedidos de verdade contra o app escutando e o Go de mentira.
import { connect, type Socket } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSession, hashToken } from '../src/auth/sessions.js';
import { PROXY_LIMITS } from '../src/mediaserver/proxy.js';
import { linkExpiry, signToken } from '../src/mediaserver/token.js';
import { accountSession } from './auth.helpers.js';
import { CHAVE, KEY_ID, openMediaWorld, TTL, type MediaWorld } from './mediaserver.go-de-mentira.js';

const key = { id: KEY_ID, secret: CHAVE };
const agora = () => Math.floor(Date.now() / 1000);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const padrao = { ...PROXY_LIMITS };

let w: MediaWorld;
let p: number;
let segRel: string;
/** nome do teste → id de uma sessão de verdade (a API recusa a sessão que o banco não conhece) */
const ids = new Map<string, string>();
/** sessões novas com esses nomes, todas numa conta só (nova, se não vier uma); devolve a conta */
async function sessoes(nomes: string[], accountId?: number): Promise<number> {
  const conta = accountId ?? (await accountSession(w.app, w.db)).accountId;
  for (const nome of nomes) {
    const { token } = await createSession(w.db, conta, { ip: '127.0.0.1', userAgent: 'teste' });
    ids.set(nome, String((await w.db.session.findUniqueOrThrow({ where: { tokenHash: hashToken(token) }, select: { id: true } })).id));
  }
  return conta;
}
/** caminho assinado com a sessão crua que vier no token */
const assinado = (sessao: string, arquivo: string) => `/s/${signToken(key, { expiresAt: linkExpiry(agora(), TTL), prefix: `${p}/`, session: sessao })}/${p}/${arquivo}`;
/** caminho assinado para a sessão de verdade com esse nome */
const caminho = (nome: string, arquivo: string) => {
  const id = ids.get(nome);
  if (!id) throw new Error(`sessão "${nome}" não criada no beforeAll`);
  return assinado(id, arquivo);
};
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
  // uma conta por nome, salvo as que dividem conta de propósito
  for (const nome of ['a', 's1', 's2', 'g1', 'g2', 'g3', 'g4', 'c1', 'i1', 'i2', 'i3', 'i4', 'mau', 'bom', 'outra', 'nova']) await sessoes([nome]);
  await sessoes(['v1', 'v2', 'v3']);
  await sessoes(Array.from({ length: 13 }, (_, i) => `conluio${i}`));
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

  it('os contadores (da sessão e da conta) descem em todo fim: mil pedidos que acabam de todo jeito em duas sessões da mesma conta, e depois o teto de cada uma ainda é exato', async () => {
    const tipos = [
      // desiste no meio do corpo
      async (s: string) => {
        const ac = new AbortController();
        const r = await fetch(url(s, 'lento.bin'), { signal: ac.signal });
        if (r.status === 200) await r.body!.getReader().read();
        ac.abort();
      },
      // desiste antes de o Go responder (ou antes de a API atender)
      async (s: string) => {
        const ac = new AbortController();
        const pedido = fetch(url(s, 'parado.bin'), { signal: ac.signal }).catch(() => undefined);
        await esperar(15);
        ac.abort();
        await pedido;
      },
      // sucesso
      async (s: string) => void (await (await fetch(url(s, segRel))).arrayBuffer()),
      // erro do Go
      async (s: string) => void (await (await fetch(url(s, 'nao-existe.m4s'))).arrayBuffer()),
    ];
    for (let i = 0; i < 1000; i += 8) await Promise.all(Array.from({ length: 8 }, (_, j) => tipos[(i + j) % tipos.length]!(j % 2 ? 'v1' : 'v2')));
    // erro de conexão: o Go fecha toda conexão nova
    w.go.maxConn = 0;
    w.go.closeIdle();
    for (let i = 0; i < 20; i++) await (await fetch(url(i % 2 ? 'v1' : 'v2', segRel))).arrayBuffer();
    w.go.maxConn = Infinity;

    await esperar(500); // os últimos fechamentos chegam à API; um contador vazado não volta nunca
    const presos = [...(await segurar('v1', 16)), ...(await segurar('v2', 16))];
    expect((await fetch(url('v1', segRel))).status).toBe(429); // teto da sessão
    expect((await fetch(url('v3', segRel))).status).toBe(429); // teto da conta: outra sessão dela, ainda vazia
    await soltar(presos);
    expect((await fetch(url('v3', segRel))).status).toBe(200);
  }, 60_000);
});

describe('teto por conta', () => {
  it('13 sessões da mesma conta com 16 conexões presas cada param no teto da conta (429), e outra conta continua tocando', async () => {
    const presos = Array.from({ length: 13 }, (_, i) => Array.from({ length: 16 }, () => preso(`conluio${i}`))).flat();
    try {
      const st = await Promise.all(presos.map((x) => x.status));
      expect([st.filter((s) => s === '200').length, st.filter((s) => s === '429').length]).toEqual([PROXY_LIMITS.perAccount, 208 - PROXY_LIMITS.perAccount]);
      const r = await fetch(url('outra', segRel));
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).equals(w.segment)).toBe(true);
    } finally {
      const antes = w.go.cutShort;
      const abertos = (await Promise.all(presos.map((x) => x.status))).filter((s) => s === '200').length;
      for (const x of presos) x.socket.destroy();
      await vi.waitFor(() => expect(w.go.cutShort - antes).toBe(abertos), { timeout: 5000 }); // as vagas voltam antes do próximo teste
    }
  }, 30_000);

  it('uma consulta ao banco por sessão, não uma por pedaço', async () => {
    const consulta = vi.spyOn(w.db.session, 'findUnique');
    try {
      for (let i = 0; i < 20; i++) expect((await fetch(url('nova', segRel))).status).toBe(200);
      expect(consulta).toHaveBeenCalledTimes(1);
    } finally {
      consulta.mockRestore();
    }
  });

  it('sessão que o banco não conhece: 403 como o do token ruim, sem chamar o Go', async () => {
    const antes = w.go.requests.length;
    for (const sessao of ['999999999', 'nao-numerica']) {
      const r = await fetch(`${w.base}${assinado(sessao, segRel)}`);
      expect([r.status, await r.text()], sessao).toEqual([403, 'proibido\n']);
    }
    expect(w.go.requests.length).toBe(antes);
    // o par: a mesma forma com uma sessão de verdade chega ao Go
    expect((await fetch(url('a', segRel))).status).toBe(200);
    expect(w.go.requests.length).toBe(antes + 1);
  });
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

describe('vazão mínima', () => {
  it('Go parado no meio do corpo por mais que a janela: a API corta os dois lados', async () => {
    PROXY_LIMITS.windowMs = 500;
    w.go.aborted = false;
    const r = await fetch(url('i1', 'lento.bin'));
    const fim = await Promise.race([ler(r), esperar(4000).then(() => ({ fim: 'preso' as const, bytes: 0 }))]);
    expect(fim.fim).toBe('cortado');
    await vi.waitFor(() => expect(w.go.aborted).toBe(true), { timeout: 2000 });
  });

  it('cliente que não lê por mais que a janela: a API corta e o contador da sessão desce', async () => {
    PROXY_LIMITS.windowMs = 500;
    const antes = w.go.cutShort;
    const presos = Array.from({ length: 16 }, () => preso('i2'));
    expect(new Set(await Promise.all(presos.map((x) => x.status)))).toEqual(new Set(['200']));
    expect((await fetch(url('i2', segRel))).status).toBe(429);
    await vi.waitFor(() => expect(w.go.cutShort - antes).toBe(16), { timeout: 4000 });
    expect((await fetch(url('i2', segRel))).status).toBe(200);
    for (const x of presos) x.socket.destroy();
  });

  // gotejando.bin: 1 byte a cada 100 ms, uns 10 por janela de 1 s, 25 no total (2,5 janelas)
  it('vivo abaixo do piso (o leitor que puxa pouco para segurar a vaga): cortado, e a vaga volta', async () => {
    Object.assign(PROXY_LIMITS, { windowMs: 1000, minBytes: 20, inFlight: 1 });
    const antes = w.go.cutShort;
    const r = await fetch(url('i3', 'gotejando.bin'));
    expect(r.status).toBe(200);
    expect((await fetch(url('bom', segRel))).status).toBe(503); // a vaga única está com ele
    const fim = await Promise.race([ler(r), esperar(6000).then(() => ({ fim: 'preso' as const, bytes: 0 }))]);
    expect(fim.fim).toBe('cortado');
    expect(fim.bytes).toBeLessThan(25);
    await vi.waitFor(() => expect(w.go.cutShort - antes).toBe(1), { timeout: 2000 });
    expect((await fetch(url('bom', segRel))).status).toBe(200);
  });

  it('vivo acima do piso, mais longo que a janela no total, chega inteiro', async () => {
    Object.assign(PROXY_LIMITS, { windowMs: 1000, minBytes: 5 });
    const antes = w.go.cutShort;
    const r = await fetch(url('i4', 'gotejando.bin'));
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
