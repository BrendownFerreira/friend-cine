import { PROGRESS_BATCH_MAX } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/index.js';
import { accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-02T10:00:00.000Z';
const T3 = '2026-01-03T10:00:00.000Z';
const ts = { createdAt: new Date(T1), updatedAt: new Date(T1) };

let app: FastifyInstance;
let db: Db;
let ana: TestSession;
let bia: TestSession;
let t1: number;
let t2: number;
let p1: number;
let p2: number;
beforeEach(async () => {
  ({ app, db } = await makeAuthApp());
  ana = await accountSession(app, db, { username: 'ana', permissions: [] });
  bia = await accountSession(app, db, { username: 'bia', permissions: [] });
  t1 = (await db.title.create({ data: { kind: 'series', name: 'Serie', nameFold: 'serie', ...ts } })).id;
  t2 = (await db.title.create({ data: { kind: 'movie', name: 'Filme', nameFold: 'filme', ...ts } })).id;
  const season = await db.season.create({ data: { titleId: t1, number: 1, ...ts } });
  const e1 = await db.episode.create({ data: { seasonId: season.id, number: 1, ...ts } });
  const e2 = await db.episode.create({ data: { seasonId: season.id, number: 2, ...ts } });
  p1 = (await db.playable.create({ data: { titleId: t1, episodeId: e1.id, ...ts } })).id;
  p2 = (await db.playable.create({ data: { titleId: t1, episodeId: e2.id, ...ts } })).id;
});
afterEach(() => app?.close());

// `conta`: a que o cliente acha que é (por padrão, a da própria sessão)
const ler = (s: TestSession, conta: number | string = s.accountId) => app.inject({ url: `/api/v1/progress?account=${conta}`, headers: s.headers });
const gravar = (s: TestSession, corpo: object, conta: number | string = s.accountId) =>
  app.inject({ method: 'PUT', url: `/api/v1/progress?account=${conta}`, headers: s.headers, payload: corpo });
const item = (playableId: number, changedAt: string, extra: object = {}) =>
  ({ playableId, position: 600, duration: 7200, finished: false, watchedAt: changedAt, changedAt, ...extra });

describe('progresso na conta', () => {
  it('sem sessão, GET e PUT dão 401', async () => {
    expect((await app.inject({ url: '/api/v1/progress?account=1' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/progress?account=1', payload: { items: [] } })).statusCode).toBe(401);
  });

  it('conta nova lê as duas listas vazias; o PUT grava e o GET devolve, com o título tirado do vídeo', async () => {
    expect((await ler(ana)).json()).toEqual({ items: [], hidden: [], now: expect.any(String) });
    await gravar(ana, { items: [{ ...item(p1, T1), titleId: t2 }] }); // o titleId do pedido é ignorado
    expect((await ler(ana)).json().items).toEqual([{ playableId: p1, titleId: t1, position: 600, duration: 7200, finished: false, watchedAt: T1, changedAt: T1 }]);
  });

  it('GET e PUT devolvem now: a hora do servidor ao responder, em ISO', async () => {
    const antes = Date.now();
    const lido = (await ler(ana)).json();
    const posto = (await gravar(ana, { items: [item(p1, T1)] })).json();
    for (const { now } of [lido, posto]) {
      expect(now).toBe(new Date(now).toISOString());
      expect(Date.parse(now)).toBeGreaterThanOrEqual(antes);
      expect(Date.parse(now)).toBeLessThanOrEqual(Date.now());
    }
    expect(Date.parse(posto.now)).toBeGreaterThanOrEqual(Date.parse(lido.now));
  });

  it('uma conta nunca lê nem grava o progresso de outra: o mesmo vídeo em duas sessões fica separado, e accountId no corpo não muda nada', async () => {
    await gravar(ana, { items: [item(p1, T1, { position: 100 })], hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
    expect((await ler(bia)).json()).toEqual({ items: [], hidden: [], now: expect.any(String) });
    await gravar(bia, { accountId: ana.accountId, items: [item(p1, T2, { position: 900 })] });
    expect((await ler(ana)).json().items[0].position).toBe(100);
    expect((await ler(bia)).json().items[0].position).toBe(900);
    expect(await db.watchProgress.count({ where: { accountId: ana.accountId } })).toBe(1);
    // devolver o título na conta da bia não mexe no que a ana tirou da lista
    expect((await gravar(bia, { hidden: [{ titleId: t1, hiddenAt: null, changedAt: T3 }] })).json().hidden).toEqual([{ titleId: t1, hiddenAt: null, changedAt: T3 }]);
    expect((await ler(ana)).json().hidden).toEqual([{ titleId: t1, hiddenAt: T1, changedAt: T1 }]);
  });

  it('o mais recente vence: gravação mais velha que a do servidor é ignorada e a resposta devolve a do servidor; mais nova substitui; igual é ignorada', async () => {
    await gravar(ana, { items: [item(p1, T2, { position: 500 })] });
    const velha = await gravar(ana, { items: [item(p1, T1, { position: 100 })] });
    expect(velha.json().items).toEqual([expect.objectContaining({ position: 500, changedAt: T2 })]);
    expect((await gravar(ana, { items: [item(p1, T2, { position: 999 })] })).json().items[0].position).toBe(500);
    expect((await gravar(ana, { items: [item(p1, T3, { position: 700, finished: true })] })).json().items[0]).toMatchObject({ position: 700, finished: true, changedAt: T3 });
  });

  it('data no futuro é cortada para a hora do servidor', async () => {
    const antes = Date.now();
    const r = (await gravar(ana, { items: [item(p1, new Date(antes + 3_600_000).toISOString())] })).json().items[0];
    for (const d of [r.changedAt, r.watchedAt]) {
      expect(Date.parse(d)).toBeGreaterThanOrEqual(antes);
      expect(Date.parse(d)).toBeLessThanOrEqual(Date.now());
    }
    // a cortada não trava o vídeo por uma hora: uma gravação de hora certa, logo depois, vence
    await new Promise((ok) => setTimeout(ok, 5));
    expect((await gravar(ana, { items: [item(p1, new Date().toISOString(), { position: 42 })] })).json().items[0].position).toBe(42);
  });

  it('vídeo inexistente no lote é ignorado sem erro e o resto grava; título inexistente nos tirados da lista também', async () => {
    const r = await gravar(ana, { items: [item(999_999, T1), item(p1, T1)], hidden: [{ titleId: 999_999, hiddenAt: T1, changedAt: T1 }, { titleId: t1, hiddenAt: T1, changedAt: T1 }] });
    expect(r.statusCode).toBe(200);
    expect(r.json().items.map((i: { playableId: number }) => i.playableId)).toEqual([p1]);
    expect(r.json().hidden.map((h: { titleId: number }) => h.titleId)).toEqual([t1]);
  });

  it('lote acima do teto é 400 e nada grava; no teto grava', async () => {
    expect((await gravar(ana, { items: Array.from({ length: PROGRESS_BATCH_MAX + 1 }, () => item(p1, T1)) })).statusCode).toBe(400);
    expect(await db.watchProgress.count()).toBe(0);
    expect((await gravar(ana, { items: Array.from({ length: PROGRESS_BATCH_MAX }, () => item(p1, T1)) })).statusCode).toBe(200);
  });

  it('tirar da lista e devolver: o mais recente vence também, e devolver é hiddenAt nulo', async () => {
    await gravar(ana, { hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
    await gravar(ana, { hidden: [{ titleId: t1, hiddenAt: null, changedAt: T2 }] });
    expect((await gravar(ana, { hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] })).json().hidden).toEqual([{ titleId: t1, hiddenAt: null, changedAt: T2 }]);
  });

  it('apagar o vídeo ou a conta apaga as linhas', async () => {
    await gravar(ana, { items: [item(p1, T1), item(p2, T1)], hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
    await db.playable.delete({ where: { id: p1 } });
    expect((await ler(ana)).json().items.map((i: { playableId: number }) => i.playableId)).toEqual([p2]);
    await db.session.deleteMany({ where: { accountId: ana.accountId } });
    await db.account.delete({ where: { id: ana.accountId } });
    expect([await db.watchProgress.count(), await db.watchHidden.count()]).toEqual([0, 0]);
  });

  it('gravar não grava atividade', async () => {
    await gravar(ana, { items: [item(p1, T1)], hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
    expect(await db.activity.count()).toBe(0);
  });

  it('a resposta vem em ordem crescente de vídeo e de título, também quando o lote vem fora de ordem', async () => {
    const r = await gravar(ana, { items: [item(p2, T1), item(p1, T1)], hidden: [{ titleId: t2, hiddenAt: T1, changedAt: T1 }, { titleId: t1, hiddenAt: T1, changedAt: T1 }] });
    expect(r.json().items.map((i: { playableId: number }) => i.playableId)).toEqual([p1, p2]);
    expect(r.json().hidden.map((h: { titleId: number }) => h.titleId)).toEqual([t1, t2]);
  });

  describe('a conta que a aba acha que é', () => {
    it('a sessão da bia com a conta da ana: GET e PUT dão 409 ACCOUNT_MISMATCH e o PUT não grava nem na ana nem na bia', async () => {
      await gravar(ana, { items: [item(p1, T1, { position: 100 })] });
      const lido = await ler(bia, ana.accountId);
      expect([lido.statusCode, lido.json().error?.code]).toEqual([409, 'ACCOUNT_MISMATCH']);
      const posto = await gravar(bia, { items: [item(p1, T3, { position: 900 })], hidden: [{ titleId: t1, hiddenAt: T3, changedAt: T3 }] }, ana.accountId);
      expect([posto.statusCode, posto.json().error?.code]).toEqual([409, 'ACCOUNT_MISMATCH']);
      expect((await ler(ana)).json()).toEqual({ items: [expect.objectContaining({ position: 100, changedAt: T1 })], hidden: [], now: expect.any(String) });
      expect((await ler(bia)).json()).toEqual({ items: [], hidden: [], now: expect.any(String) });
    });

    it('com a conta certa segue 200; sem a conta, ou com valor que não é inteiro positivo, é 400; conta que não existe é 409', async () => {
      expect((await ler(ana)).statusCode).toBe(200);
      expect((await gravar(ana, { items: [item(p1, T1)] })).statusCode).toBe(200);
      for (const url of ['/api/v1/progress', '/api/v1/progress?account=', '/api/v1/progress?account=x', '/api/v1/progress?account=0']) {
        expect((await app.inject({ url, headers: ana.headers })).statusCode, url).toBe(400);
        expect((await app.inject({ method: 'PUT', url, headers: ana.headers, payload: { items: [item(p2, T2)] } })).statusCode, url).toBe(400);
      }
      expect((await ler(ana, 999_999)).statusCode).toBe(409);
      expect((await gravar(ana, { items: [item(p2, T2)] }, 999_999)).statusCode).toBe(409);
      expect((await ler(ana)).json().items.map((i: { playableId: number }) => i.playableId)).toEqual([p1]); // o 400 e o 409 não gravaram
    });
  });
});
