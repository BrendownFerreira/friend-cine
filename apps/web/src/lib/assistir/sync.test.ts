// @vitest-environment jsdom
import { PROGRESS_BATCH_MAX, type ProgressBatch } from '@friend-cine/shared';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { account } from '../auth/actor';
import { changes } from './changes';
import { hideFromContinue, listContinue, markUnseen } from './continue';
import { CLOCK_KEY, type Progress, readHidden, readPending, readProgress, readTitleRecord, readVideoProgress, readVideoRecord, resumeFrom, saveProgress, setProgressOwner } from './progress';
import { FLUSH_DELAY_MS, flushProgress, pullProgress, startProgressSync } from './sync';
import { trackProgress } from './track';

type Linha = { playableId: number; titleId: number; position: number; duration: number | null; finished: boolean; watchedAt: string; changedAt: string };
type Oculto = { titleId: number; hiddenAt: string | null; changedAt: string };
type Pedido = { method: string; body: ProgressBatch & { items: { playableId: number; position: number }[] }; keepalive: boolean | undefined; conta: number; account: number | null };

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Um servidor de mentira com a regra da API: por conta, o mais recente vence, o futuro é cortado e vídeo ou título que não existe é ignorado.
 * `conta` é a do cookie; o pedido do progresso leva `account` (a que a aba acha que é) e, se difere do cookie, é recusado com 409 sem tocar em nada.
 */
function servidor() {
  const linhas = new Map<string, Linha>();
  const ocultos = new Map<string, Oculto>();
  const esperando: Array<() => void> = [];
  const s = {
    pedidos: [] as Pedido[],
    sessoes: 0, // quantas vezes a sessão foi relida (authMe)
    sessaoDiz: null as number | null, // a conta que a leitura da sessão devolve, quando difere do cookie (para o caso que não deveria ocorrer)
    conta: 1,
    fora: false,
    falhaGet: false,
    falhaPut: false,
    parado: false,
    relogio: () => Date.now(),
    /** vídeo → título dos que existem */
    videos: { 12: 7, 13: 7, 30: 3, 31: 3, 32: 3 } as Record<number, number>,
    titulos: new Set([1, 3, 7, 8]),
    linha: (conta: number, video: number) => linhas.get(`${conta}:${video}`),
    oculto: (conta: number, titulo: number) => ocultos.get(`${conta}:${titulo}`),
    poe(conta: number, video: number, r: { position: number; changedAt: number; watchedAt?: number; finished?: boolean; duration?: number | null }) {
      linhas.set(`${conta}:${video}`, {
        playableId: video, titleId: s.videos[video]!, position: r.position, duration: r.duration === undefined ? 7200 : r.duration,
        finished: r.finished ?? false, watchedAt: iso(r.watchedAt ?? r.changedAt), changedAt: iso(r.changedAt),
      });
    },
    poeOculto: (conta: number, titulo: number, hiddenAt: number | null, changedAt: number) =>
      void ocultos.set(`${conta}:${titulo}`, { titleId: titulo, hiddenAt: hiddenAt === null ? null : iso(hiddenAt), changedAt: iso(changedAt) }),
    solta: () => esperando.splice(0).forEach((f) => f()),
  };
  const estado = (conta: number, so?: { videos: number[]; titulos: number[] }) => ({
    now: iso(s.relogio()),
    items: [...linhas].filter(([k, l]) => k.startsWith(`${conta}:`) && (!so || so.videos.includes(l.playableId))).map(([, l]) => l),
    hidden: [...ocultos].filter(([k, h]) => k.startsWith(`${conta}:`) && (!so || so.titulos.includes(h.titleId))).map(([, h]) => h),
  });
  const aplicar = (conta: number, body: Pedido['body']) => {
    const agora = s.relogio();
    const corta = (v: string) => Math.min(Date.parse(v), agora);
    const itens = body.items ?? [];
    const tirados = body.hidden ?? [];
    for (const i of itens as unknown as Linha[]) {
      const titleId = s.videos[i.playableId];
      const atual = linhas.get(`${conta}:${i.playableId}`);
      if (titleId === undefined || (atual && corta(i.changedAt) <= Date.parse(atual.changedAt))) continue;
      linhas.set(`${conta}:${i.playableId}`, { ...i, titleId, watchedAt: iso(corta(i.watchedAt)), changedAt: iso(corta(i.changedAt)) });
    }
    for (const h of tirados) {
      const atual = ocultos.get(`${conta}:${h.titleId}`);
      if (!s.titulos.has(h.titleId) || (atual && corta(h.changedAt) <= Date.parse(atual.changedAt))) continue;
      ocultos.set(`${conta}:${h.titleId}`, { titleId: h.titleId, hiddenAt: h.hiddenAt === null ? null : iso(corta(h.hiddenAt)), changedAt: iso(corta(h.changedAt)) });
    }
    return estado(conta, { videos: itens.map((i) => i.playableId).filter((v) => s.videos[v] !== undefined), titulos: tirados.map((h) => h.titleId).filter((t) => s.titulos.has(t)) });
  };
  // o pedido é registrado na hora em que sai, e a conta é a do cookie desse momento
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url.startsWith('/api/v1/auth/me')) {
      s.sessoes++;
      return Promise.resolve(Response.json({ account: me(s.sessaoDiz ?? s.conta), mail: false, publicUrl: null }));
    }
    const method = init.method ?? 'GET';
    const conta = s.conta;
    const account = new URL(url, 'http://x').searchParams.get('account');
    const body = init.body ? (JSON.parse(String(init.body)) as Pedido['body']) : (undefined as never);
    s.pedidos.push({ method, body, keepalive: init.keepalive, conta, account: account === null ? null : Number(account) });
    if (Number(account) !== conta) return Promise.resolve(Response.json({ error: { code: 'ACCOUNT_MISMATCH', message: 'A conta desta aba não é a da sessão.' } }, { status: 409 }));
    if (s.fora || (s.falhaGet && method === 'GET') || (s.falhaPut && method === 'PUT')) return Promise.reject(new TypeError('fetch failed'));
    const responde = () => Response.json(method === 'GET' ? estado(conta) : aplicar(conta, body));
    if (s.parado) return new Promise<Response>((ok) => esperando.push(() => ok(responde())));
    return Promise.resolve(responde());
  });
  return s;
}

const me = (id: number) => ({ id, username: 'u', email: null, displayName: 'u', role: { id: 2, slug: 'user', name: 'Usuário' }, permissions: [], mustChangePassword: false });
const entrar = (id: number) => account.set(me(id));
const puts = (s: ReturnType<typeof servidor>) => s.pedidos.filter((p) => p.method === 'PUT');
const gets = (s: ReturnType<typeof servidor>) => s.pedidos.filter((p) => p.method === 'GET');

const reg = (playableId: number, position: number, at: number, extra: Partial<Progress> = {}): Progress => ({ playableId, position, duration: 7200, updatedAt: at, finished: false, changedAt: at, ...extra });
/** o que o navegador da conta já tem guardado antes de abrir o site */
const semear = (conta: number, r: Progress) => localStorage.setItem(`friend-cine:conta:${conta}:progresso-video:${r.playableId}`, JSON.stringify(r));
const semearTitulo = (conta: number, titulo: number, r: Progress) => localStorage.setItem(`friend-cine:conta:${conta}:progresso:${titulo}`, JSON.stringify(r));

function jogador() {
  const s = { time: 0, paused: true };
  const player = { getTime: () => s.time, isPaused: () => s.paused, on: () => () => {} };
  return { s, player };
}

let srv: ReturnType<typeof servidor>;
let pararSync: () => void;
const rastros: Array<() => void> = [];
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  srv = servidor();
  account.set(undefined);
  setProgressOwner(null);
  pararSync = startProgressSync();
});
afterEach(() => {
  rastros.splice(0).forEach((parar) => parar());
  pararSync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

describe('ao abrir o site', () => {
  it('o registro do servidor mais novo desce, o do navegador mais novo sobe no mesmo passo', async () => {
    srv.poe(1, 12, { position: 900, changedAt: 3000 });
    srv.poe(1, 13, { position: 50, changedAt: 1000 });
    semear(1, reg(12, 600, 2000));
    semear(1, reg(13, 400, 2500));
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoProgress(12)?.position).toBe(900);
    expect(srv.linha(1, 13)).toMatchObject({ position: 400 });
    expect(puts(srv)).toHaveLength(1);
  });

  it('num aparelho sem nada o registro do título se monta pelo que desceu, sem atropelar o episódio que está no meio', async () => {
    srv.poe(1, 30, { position: 1490, changedAt: 6000, watchedAt: 5000, finished: true, duration: 1500 });
    srv.poe(1, 31, { position: 600, changedAt: 5000, watchedAt: 5000, duration: 1500 });
    srv.poe(1, 32, { position: 1490, changedAt: 7000, watchedAt: 5000, finished: true, duration: 1500 });
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readProgress(3)).toMatchObject({ playableId: 31, finished: false });
    expect(listContinue().map((e) => e.titleId)).toEqual([3]);
  });

  it('o episódio visto mais tarde, de hora igual, assume o título quando o do título também está visto', async () => {
    srv.poe(1, 30, { position: 1490, changedAt: 6000, watchedAt: 5000, finished: true, duration: 1500 });
    srv.poe(1, 32, { position: 1490, changedAt: 7000, watchedAt: 5000, finished: true, duration: 1500 });
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readProgress(3)).toMatchObject({ playableId: 32, finished: true });
  });

  it('não visto atravessa: o registro velho de outro aparelho não ressuscita', async () => {
    srv.poe(1, 12, { position: 0, changedAt: 5000, watchedAt: 1000 });
    semear(1, reg(12, 7000, 1000));
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoProgress(12)).toBeNull();
    expect(readVideoRecord(12)).toMatchObject({ position: 0, changedAt: 5000 });
    expect(puts(srv).flatMap((p) => p.body.items)).toEqual([]);
  });

  it('o tirado da lista do servidor, mais novo, desce; o do navegador, mais novo, sobe', async () => {
    srv.poeOculto(1, 7, 4000, 4000);
    srv.poeOculto(1, 8, 1000, 1000);
    localStorage.setItem('friend-cine:conta:1:continuar-oculto:7', JSON.stringify({ hiddenAt: null, changedAt: 3000 }));
    localStorage.setItem('friend-cine:conta:1:continuar-oculto:8', JSON.stringify({ hiddenAt: null, changedAt: 2000 }));
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readHidden(7)).toEqual({ hiddenAt: 4000, changedAt: 4000 });
    expect(srv.oculto(1, 8)).toMatchObject({ hiddenAt: null, changedAt: iso(2000) });
  });
});

describe('a fila de envio', () => {
  it('junta gravações seguidas num pedido só, com a última posição, depois do atraso contado da primeira', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    srv.pedidos.length = 0;
    for (const [pos, t] of [[100, 1000], [105, 2000], [110, 3000]] as const) saveProgress(7, { playableId: 12, position: pos, duration: 7200 }, t);
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS - 1);
    expect(srv.pedidos).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(srv.pedidos).toHaveLength(1);
    expect(srv.pedidos[0]!.body.items).toEqual([expect.objectContaining({ playableId: 12, position: 110 })]);
  });

  it('sem rede fica guardada e sai depois, inclusive depois de recarregar', async () => {
    srv.fora = true;
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    await vi.runAllTimersAsync();
    expect(readPending()).toEqual({ videos: [12], hidden: [] });
    pararSync(); // simula fechar a aba: solta os ouvintes e o módulo esquece o estado em memória
    srv.fora = false;
    pararSync = startProgressSync();
    await vi.runAllTimersAsync();
    expect(srv.linha(1, 12)).toMatchObject({ position: 100 });
    expect(readPending()).toEqual({ videos: [], hidden: [] });
  });

  it('voltar a rede (online) manda a fila', async () => {
    srv.fora = true;
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    await vi.runAllTimersAsync();
    srv.fora = false;
    window.dispatchEvent(new Event('online'));
    await vi.runAllTimersAsync();
    expect(srv.linha(1, 12)).toMatchObject({ position: 100 });
  });

  it('ao sair da página a última posição vai na hora, com keepalive', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    srv.pedidos.length = 0;
    const f = jogador();
    rastros.push(trackProgress(f.player, { titleId: 7, playableId: 12, duration: 7200 }));
    f.s.time = 130;
    window.dispatchEvent(new Event('pagehide'));
    expect(srv.pedidos.at(-1)).toMatchObject({ method: 'PUT', keepalive: true });
    expect(srv.pedidos.at(-1)!.body.items).toEqual([expect.objectContaining({ playableId: 12, position: 130 })]);
  });

  it('esconder a aba manda o pendente na hora, com keepalive', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    srv.pedidos.length = 0;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(puts(srv)).toHaveLength(1);
    expect(srv.pedidos[0]!.keepalive).toBe(true);
  });

  it('lote acima do teto sai em pedidos de até 200', async () => {
    for (let i = 0; i < PROGRESS_BATCH_MAX + 1; i++) {
      srv.videos[1000 + i] = 7;
      semear(1, reg(1000 + i, 100, 1000));
    }
    entrar(1);
    await vi.runAllTimersAsync();
    expect(puts(srv).map((p) => p.body.items.length)).toEqual([PROGRESS_BATCH_MAX, 1]);
    expect(readPending()).toEqual({ videos: [], hidden: [] });
  });
});

describe('gravações que atravessam', () => {
  it('Desfazer atravessa: a gravação nova devolve o registro no servidor', async () => {
    entrar(1);
    saveProgress(7, { playableId: 12, position: 7000, duration: 7200 }, 1000);
    vi.setSystemTime(5000);
    const undo = markUnseen(7, [12]);
    await vi.runAllTimersAsync();
    expect(srv.linha(1, 12)).toMatchObject({ position: 0 });
    vi.setSystemTime(6000);
    undo();
    await vi.runAllTimersAsync();
    expect(srv.linha(1, 12)).toMatchObject({ position: 7000, changedAt: iso(6000) });
  });

  it('tirar da lista e o Desfazer atravessam', async () => {
    entrar(1);
    const undo = hideFromContinue(7, 5000);
    await vi.runAllTimersAsync();
    expect(srv.oculto(1, 7)).toMatchObject({ hiddenAt: iso(5000), changedAt: iso(5000) });
    vi.setSystemTime(6000);
    undo();
    await vi.runAllTimersAsync();
    expect(srv.oculto(1, 7)).toMatchObject({ hiddenAt: null, changedAt: iso(6000) });
  });
});

describe('a resposta do servidor corrige o navegador', () => {
  it('gravação mais velha que a do servidor fica com a do servidor', async () => {
    srv.poe(1, 12, { position: 900, changedAt: 9000 });
    srv.falhaGet = true; // o navegador não o viu
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    await vi.runAllTimersAsync();
    expect(readVideoProgress(12)).toMatchObject({ position: 900, changedAt: 9000 });
  });

  it('relógio adiantado: a hora cortada substitui o registro local, que não volta a vencer na próxima abertura', async () => {
    vi.setSystemTime(1_000_000);
    srv.relogio = () => 500_000; // o servidor está atrás do aparelho
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1_000_000);
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)?.changedAt).toBe(500_000);
    srv.pedidos.length = 0;
    await pullProgress();
    await vi.runAllTimersAsync();
    expect(puts(srv)).toHaveLength(0);
  });

  it('vídeo apagado no servidor: o registro local que o servidor ignorou sai do navegador, com o do título, e não volta a ser mandado', async () => {
    semear(1, reg(12, 100, 1000));
    semear(1, reg(99, 100, 1000));
    semearTitulo(1, 9, reg(99, 100, 1000));
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoRecord(99)).toBeNull();
    expect(readTitleRecord(9)).toBeNull();
    expect(readVideoProgress(12)).not.toBeNull();
    srv.pedidos.length = 0;
    await pullProgress();
    await vi.runAllTimersAsync();
    expect(puts(srv)).toHaveLength(0);
  });

  it('o que mudou no navegador durante o envio não é pisado pela resposta e continua na fila', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    srv.parado = true;
    void flushProgress();
    saveProgress(7, { playableId: 12, position: 300, duration: 7200 }, 2000);
    srv.parado = false;
    srv.solta();
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toMatchObject({ position: 300, changedAt: 2000 });
    expect(srv.linha(1, 12)).toMatchObject({ position: 300 });
    expect(readPending()).toEqual({ videos: [], hidden: [] });
  });
});

describe('a adoção do progresso sem dono', () => {
  const semDono = () => {
    const r = JSON.stringify({ playableId: 12, position: 600, duration: 7200, updatedAt: 1000, finished: false });
    localStorage.setItem('friend-cine:progresso-video:12', r);
    localStorage.setItem('friend-cine:progresso:7', r);
    localStorage.setItem('friend-cine:continuar-oculto:8', '1500');
  };

  it('vai para a primeira conta que entra, uma vez só', async () => {
    semDono();
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readProgress(7)).toMatchObject({ playableId: 12, position: 600, changedAt: 1000 });
    expect(readHidden(8)).toEqual({ hiddenAt: 1500, changedAt: 1500 });
    expect(srv.linha(1, 12)).toMatchObject({ position: 600 });
    expect(Object.keys(localStorage).filter((k) => !k.startsWith('friend-cine:conta:') && k !== CLOCK_KEY)).toEqual([]);
    srv.conta = 2;
    entrar(2);
    await vi.runAllTimersAsync();
    expect(readProgress(7)).toBeNull();
    expect(srv.linha(2, 12)).toBeUndefined();
  });

  it('só do título, sem o registro do vídeo, vira também o do vídeo; o corrompido some sem ir para a conta', async () => {
    localStorage.setItem('friend-cine:progresso:7', JSON.stringify({ playableId: 12, position: 600, duration: 7200, updatedAt: 1000, finished: false }));
    localStorage.setItem('friend-cine:progresso:3', '{lixo');
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toMatchObject({ position: 600 });
    expect(readTitleRecord(3)).toBeNull();
    expect(Object.keys(localStorage).filter((k) => !k.startsWith('friend-cine:conta:') && k !== CLOCK_KEY)).toEqual([]);
  });

  it('não sobrescreve o progresso mais novo da conta', async () => {
    srv.poe(1, 12, { position: 900, changedAt: 5000 });
    semDono();
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoProgress(12)?.position).toBe(900);
    expect(srv.linha(1, 12)).toMatchObject({ position: 900 });
  });

  it('não sobrescreve o registro mais novo que a conta já tem no navegador', async () => {
    semear(1, reg(12, 900, 5000));
    semDono();
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toMatchObject({ position: 900, changedAt: 5000 });
  });
});

describe('uma conta de cada vez', () => {
  it('outra conta entrando troca de histórico e não manda a fila da anterior', async () => {
    srv.fora = true;
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    await vi.runAllTimersAsync();
    expect(puts(srv)).toHaveLength(1); // o envio da conta 1 que falhou
    srv.pedidos.length = 0;
    srv.fora = false;
    srv.conta = 2;
    entrar(2);
    await vi.runAllTimersAsync();
    expect(puts(srv).flatMap((p) => p.body.items)).toEqual([]);
    expect(readProgress(7)).toBeNull();
  });

  it('troca de conta no meio do pedido: a resposta da conta anterior não entra na cópia da nova', async () => {
    srv.poe(1, 12, { position: 900, changedAt: 3000 });
    srv.parado = true;
    entrar(1); // o GET da conta 1 fica pendurado
    srv.conta = 2;
    entrar(2);
    srv.solta(); // responde o GET da conta 1, com o vídeo 12, e o da conta 2
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toBeNull();
    setProgressOwner(1);
    expect(readVideoRecord(12)).toBeNull();
  });

  it('troca de conta no meio do envio: a resposta da conta anterior não entra na cópia da nova', async () => {
    srv.poe(1, 12, { position: 900, changedAt: 9000 });
    srv.falhaGet = true;
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    srv.parado = true;
    void flushProgress(); // o PUT da conta 1 fica pendurado
    srv.parado = false;
    srv.conta = 2;
    semear(2, reg(12, 50, 1000)); // da conta 2, com a mesma hora que o envio da conta 1 levou
    entrar(2);
    srv.solta(); // responde o PUT da conta 1, com o vídeo 12 (900)
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toMatchObject({ position: 50, changedAt: 1000 });
    setProgressOwner(1);
    expect(readVideoRecord(12)).toMatchObject({ position: 100 }); // a cópia da conta 1 ficou como estava, com a fila para a próxima vez
    expect(readPending()).toEqual({ videos: [12], hidden: [] });
  });

  it('sair da conta esquece o dono; entrar de novo na mesma junta de novo', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    entrar(1);
    expect(gets(srv)).toHaveLength(1); // o mesmo id de novo (trocar a senha) não repete
    account.set(null);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    expect(readProgress(7)).toBeNull();
    entrar(1);
    await vi.runAllTimersAsync();
    expect(gets(srv)).toHaveLength(2);
  });
});

describe('a tela de assistir não espera a rede', () => {
  it('com o servidor sem responder, ler e gravar respondem na hora', () => {
    srv.parado = true;
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    expect(readVideoProgress(12, 7)?.position).toBe(100);
    expect(resumeFrom(readVideoProgress(12, 7), 12)).toBe(100);
  });

  it('voltar a ficar visível relê as telas na hora e junta com o servidor', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    const antes = get(changes);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(get(changes)).toBe(antes + 1);
    await vi.runAllTimersAsync();
    expect(gets(srv)).toHaveLength(2);
  });

  it('sem armazenamento, a junção e a fila não lançam', async () => {
    srv.poe(1, 12, { position: 900, changedAt: 3000 });
    const boom = () => {
      throw new DOMException('bloqueado', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom, key: boom, length: 3 });
    expect(() => entrar(1)).not.toThrow();
    expect(() => saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000)).not.toThrow();
    await vi.runAllTimersAsync(); // rejeitaria se a junção lançasse
    await expect(flushProgress()).resolves.toBeUndefined();
  });
});

describe('a conta da aba contra a da sessão', () => {
  const voltarAVer = () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const contas = (metodo: string) => srv.pedidos.filter((p) => p.method === metodo).map((p) => p.account);

  it('o GET e o PUT levam a conta que a aba acha que é', async () => {
    entrar(1);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    await vi.runAllTimersAsync();
    expect([contas('GET'), contas('PUT')]).toEqual([[1], [1]]);
  });

  it('409 no GET: a conta da sessão é outra; nada desce para a cópia da conta da aba, a sessão é relida uma vez e o pull seguinte é da conta nova', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    srv.poe(2, 12, { position: 900, changedAt: 3000 }); // o progresso da conta que entrou em outra aba
    srv.conta = 2;
    srv.pedidos.length = 0;
    srv.sessoes = 0;
    voltarAVer(); // esta aba ainda acha que é a conta 1
    await vi.runAllTimersAsync();
    expect(contas('GET')).toEqual([1, 2]); // o da conta 1 foi recusado; depois da sessão relida, o da conta 2
    expect(srv.sessoes).toBe(1);
    expect(readVideoRecord(12)).toMatchObject({ position: 900 }); // a cópia da conta 2
    setProgressOwner(1);
    expect(readVideoRecord(12)).toBeNull(); // a da conta 1 ficou como estava
    expect(readPending()).toEqual({ videos: [], hidden: [] });
  });

  it('409 no PUT: a fila da conta da aba fica intacta e não sobe para a conta da sessão; a sessão é relida uma vez', async () => {
    entrar(1);
    await vi.advanceTimersByTimeAsync(0);
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
    srv.conta = 2;
    srv.pedidos.length = 0;
    srv.sessoes = 0;
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    await vi.runAllTimersAsync();
    expect(contas('PUT')).toEqual([1]); // uma tentativa só, sem laço
    expect(srv.sessoes).toBe(1);
    expect(srv.linha(1, 12) ?? srv.linha(2, 12)).toBeUndefined(); // nada gravado, nem na conta da aba nem na da sessão
    expect(contas('GET')).toEqual([2]); // a sessão virou a conta 2 e o pull dela saiu
    setProgressOwner(1);
    expect(readVideoRecord(12)).toMatchObject({ position: 100 });
    expect(readPending()).toEqual({ videos: [12], hidden: [] }); // guardada na chave da conta 1 para quando ela voltar
  });

  it('se depois de relida a sessão ainda for a mesma da aba, não repete: um 409, uma releitura', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    srv.conta = 2; // o servidor recusa a conta 1…
    srv.sessaoDiz = 1; // …mas a leitura da sessão volta a dizer conta 1
    srv.pedidos.length = 0;
    srv.sessoes = 0;
    voltarAVer();
    await vi.runAllTimersAsync();
    expect([contas('GET'), srv.sessoes]).toEqual([[1], 1]);
  });
});

describe('o relógio do aparelho não manda no progresso', () => {
  const H = 3_600_000;
  const real = 10 * H; // 10:00 de verdade

  it('relógio adiantado e a resposta do envio perdida ao fechar: a posição de outro aparelho, gravada depois da reabertura, vence', async () => {
    // o aparelho A está 1 h adiantado e fechou a aba na posição 600 às 10:00: o servidor cortou para 10:00, mas a resposta não chegou a ser
    // aplicada, e a cópia local ficou com 11:00
    srv.poe(1, 12, { position: 600, changedAt: real });
    semear(1, reg(12, 600, real + H));
    // A reabre às 10:30 (no relógio dele, 11:30) e o envio falha: a hora do futuro não pode ficar valendo
    srv.relogio = () => real + 0.5 * H;
    vi.setSystemTime(real + 1.5 * H);
    srv.falhaPut = true;
    entrar(1);
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toMatchObject({ position: 600, changedAt: real + 0.5 * H });
    // B (relógio certo) assiste até 2700, gravado às 10:45, depois da reabertura de A
    srv.poe(1, 12, { position: 2700, changedAt: real + 0.75 * H });
    srv.relogio = () => real + 0.8 * H;
    vi.setSystemTime(real + 1.8 * H);
    srv.falhaPut = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.runAllTimersAsync();
    expect(readVideoRecord(12)).toMatchObject({ position: 2700 });
    expect(srv.linha(1, 12)).toMatchObject({ position: 2700 });
  });

  it('relógio atrasado: com a diferença aprendida na junção, a gravação nova vence a que já estava na conta', async () => {
    srv.poe(1, 12, { position: 600, changedAt: real }); // de outro aparelho, às 10:00
    srv.relogio = () => real + 0.5 * H; // agora são 10:30...
    vi.setSystemTime(real - 0.5 * H); // ...e o aparelho marca 09:30
    entrar(1);
    await vi.runAllTimersAsync();
    saveProgress(7, { playableId: 12, position: 700, duration: 7200 });
    await vi.runAllTimersAsync();
    expect(srv.linha(1, 12)).toMatchObject({ position: 700 });
    expect(readVideoRecord(12)).toMatchObject({ position: 700 });
  });

  it('a resposta do envio também ensina a diferença', async () => {
    srv.falhaGet = true;
    srv.relogio = () => real;
    vi.setSystemTime(real + H);
    entrar(1);
    await vi.runAllTimersAsync();
    expect(localStorage.getItem(CLOCK_KEY)).toBeNull();
    saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, real);
    await vi.runAllTimersAsync();
    expect(Number(localStorage.getItem(CLOCK_KEY))).toBeLessThan(-H + 60_000);
  });
});

describe('o tirado da lista que o servidor ignorou', () => {
  it('título que não existe mais sai do navegador e da fila: quatro junções seguidas mandam um PUT só com ele', async () => {
    localStorage.setItem('friend-cine:conta:1:continuar-oculto:99', JSON.stringify({ hiddenAt: 1000, changedAt: 1000 }));
    entrar(1);
    await vi.runAllTimersAsync();
    for (let i = 0; i < 3; i++) {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.runAllTimersAsync();
    }
    expect(gets(srv)).toHaveLength(4);
    expect(puts(srv).filter((p) => p.body.hidden?.some((h) => h.titleId === 99))).toHaveLength(1);
    expect(readHidden(99)).toBeNull();
    expect(readPending()).toEqual({ videos: [], hidden: [] });
  });

  it('o que mudou no navegador durante o envio não é apagado pela resposta: vai no lote seguinte e só então sai', async () => {
    entrar(1);
    await vi.runAllTimersAsync();
    hideFromContinue(99, 1000);
    srv.parado = true;
    void flushProgress();
    hideFromContinue(99, 2000);
    srv.parado = false;
    srv.solta();
    await vi.runAllTimersAsync();
    expect(puts(srv).flatMap((p) => (p.body.hidden ?? []).map((h) => h.changedAt))).toEqual([iso(1000), iso(2000)]);
    expect(readHidden(99)).toBeNull();
    expect(readPending()).toEqual({ videos: [], hidden: [] });
  });
});
