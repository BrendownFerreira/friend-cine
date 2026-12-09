// @vitest-environment jsdom
import { PROGRESS_BATCH_MAX, routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mockAuth } from './auth';
import { handlers } from './handlers';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

type Json = { items: { playableId: number; position: number; changedAt: string }[]; hidden: { titleId: number; hiddenAt: string | null; changedAt: string }[] };
// `conta`: a que a aba acha que é (por padrão, a da sessão simulada)
const call = async (name: keyof typeof routes, body?: unknown, conta: number = mockAuth.me().account!.id) => {
  const route = routes[name];
  const res = await fetch(new URL(`${route.path}?account=${conta}`, location.href), { method: route.method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => null)) as Json };
};
const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';
const T3 = '2026-12-03T10:00:00.000Z';
const item = (playableId: number, changedAt: string, extra: object = {}) => ({ playableId, position: 600, duration: 7200, finished: false, watchedAt: changedAt, changedAt, ...extra });

beforeEach(() => {
  mockAuth.reset();
  localStorage.clear();
});

describe('progresso simulado', () => {
  it('por conta: a convidada e a convidadora não se enxergam', async () => {
    mockAuth.actAs('guest');
    await call('syncProgress', { items: [item(1, T1)] });
    mockAuth.actAs('inviter');
    expect((await call('getProgress')).json).toEqual({ items: [], hidden: [], now: expect.any(String) });
  });
  it('GET e PUT devolvem now: a hora do simulado ao responder, em ISO', async () => {
    mockAuth.actAs('guest');
    const antes = Date.now();
    const lido = (await call('getProgress')).json as unknown as { now: string };
    const posto = (await call('syncProgress', { items: [item(1, T1)] })).json as unknown as { now: string };
    for (const { now } of [lido, posto]) {
      expect(now).toBe(new Date(now).toISOString());
      expect(Date.parse(now)).toBeGreaterThanOrEqual(antes);
      expect(Date.parse(now)).toBeLessThanOrEqual(Date.now());
    }
  });
  it('conta da aba diferente da da sessão: GET e PUT dão 409 ACCOUNT_MISMATCH e nada grava', async () => {
    mockAuth.actAs('guest');
    const outra = mockAuth.me().account!.id + 1;
    for (const [name, body] of [['getProgress', undefined], ['syncProgress', { items: [item(1, T1)] }]] as const) {
      const r = await call(name, body, outra);
      expect([name, r.status, (r.json as unknown as { error?: { code: string } }).error?.code]).toEqual([name, 409, 'ACCOUNT_MISMATCH']);
    }
    expect((await call('getProgress')).json).toEqual({ items: [], hidden: [], now: expect.any(String) });
  });
  it('o mais recente vence e a resposta devolve o que ficou; futuro cortado; vídeo inexistente ignorado', async () => {
    mockAuth.actAs('guest');
    await call('syncProgress', { items: [item(1, T2, { position: 500 })] });
    expect((await call('syncProgress', { items: [item(1, T1, { position: 100 }), item(999_999, T1)] })).json).toEqual({ items: [expect.objectContaining({ playableId: 1, position: 500 })], hidden: [], now: expect.any(String) });
    expect((await call('syncProgress', { items: [item(1, T2, { position: 999 })] })).json.items[0]?.position).toBe(500); // igual é ignorado
    expect((await call('syncProgress', { items: [item(1, T3, { position: 700 })] })).json.items[0]?.position).toBe(700);
    const r = (await call('syncProgress', { items: [item(1, new Date(Date.now() + 3_600_000).toISOString())] })).json;
    expect(Date.parse(r.items[0]!.changedAt)).toBeLessThanOrEqual(Date.now());
  });
  it('tirar da lista: o mais recente vence, devolver é hiddenAt nulo, título inexistente é ignorado', async () => {
    mockAuth.actAs('guest');
    await call('syncProgress', { hidden: [{ titleId: 1, hiddenAt: T1, changedAt: T1 }] });
    await call('syncProgress', { hidden: [{ titleId: 1, hiddenAt: null, changedAt: T2 }] });
    const r = (await call('syncProgress', { hidden: [{ titleId: 1, hiddenAt: T1, changedAt: T1 }, { titleId: 999_999, hiddenAt: T1, changedAt: T1 }] })).json;
    expect(r.hidden).toEqual([{ titleId: 1, hiddenAt: null, changedAt: T2 }]);
    expect((await call('getProgress')).json.hidden).toHaveLength(1);
  });
  it('lote acima do teto é 400', async () => {
    mockAuth.actAs('guest');
    expect((await call('syncProgress', { items: Array.from({ length: PROGRESS_BATCH_MAX + 1 }, () => item(1, T1)) })).status).toBe(400);
  });
  it('fica no localStorage: o que uma aba gravou, outra lê', async () => {
    mockAuth.actAs('guest');
    await call('syncProgress', { items: [item(1, T1)] });
    expect(JSON.parse(localStorage.getItem('friend-cine:mock-progresso')!)['2'].items).toHaveLength(1);
  });
});
