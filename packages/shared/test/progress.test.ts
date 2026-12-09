import { describe, expect, it } from 'vitest';
import { ErrorCode, PROGRESS_BATCH_MAX, ProgressBatchSchema, ProgressStateSchema, WatchProgressInputSchema, routes } from '../src/index.js';

const item = { playableId: 1, position: 10, duration: null, finished: false, watchedAt: '2026-12-09T10:00:00.000Z', changedAt: '2026-12-09T10:00:00.000Z' };

describe('progresso na conta', () => {
  it('caminhos e métodos do progresso', () => {
    expect([`${routes.getProgress.method} ${routes.getProgress.path}`, `${routes.syncProgress.method} ${routes.syncProgress.path}`]).toEqual(['GET /api/v1/progress', 'PUT /api/v1/progress']);
  });

  it('as duas rotas pedem a conta que a aba acha que é: inteiro positivo, vindo de texto', () => {
    for (const r of [routes.getProgress, routes.syncProgress]) {
      expect(r.query.parse({ account: '7' })).toEqual({ account: 7 });
      for (const ruim of [{}, { account: '' }, { account: 'x' }, { account: '0' }, { account: '-1' }, { account: '1.5' }]) expect(r.query.safeParse(ruim).success, JSON.stringify(ruim)).toBe(false);
    }
    expect(ErrorCode.options).toContain('ACCOUNT_MISMATCH');
  });

  it('o lote não tem id de conta nem título por item, e tem teto de 200', () => {
    expect(PROGRESS_BATCH_MAX).toBe(200);
    expect(ProgressBatchSchema.parse({ accountId: 9, items: [{ ...item, titleId: 5 }] })).toEqual({ items: [item], hidden: [] });
    expect(ProgressBatchSchema.safeParse({ items: Array(200).fill(item) }).success).toBe(true);
    expect(ProgressBatchSchema.safeParse({ items: Array(201).fill(item) }).success).toBe(false);
    const oculto = { titleId: 1, hiddenAt: null, changedAt: item.changedAt };
    expect(ProgressBatchSchema.safeParse({ hidden: Array(200).fill(oculto) }).success).toBe(true);
    expect(ProgressBatchSchema.safeParse({ hidden: Array(201).fill(oculto) }).success).toBe(false);
  });

  it('posição negativa, duração zero e data que não é ISO são recusadas', () => {
    expect(WatchProgressInputSchema.safeParse({ ...item, position: -1 }).success).toBe(false);
    expect(WatchProgressInputSchema.safeParse({ ...item, duration: 0 }).success).toBe(false);
    expect(WatchProgressInputSchema.safeParse({ ...item, changedAt: 'ontem' }).success).toBe(false);
    expect(WatchProgressInputSchema.safeParse({ ...item, watchedAt: 'ontem' }).success).toBe(false);
    expect(WatchProgressInputSchema.safeParse(item).success).toBe(true);
  });

  it('o estado devolvido leva o título de cada vídeo, os tirados da lista e a hora do servidor', () => {
    const now = '2026-12-09T10:00:05.000Z';
    expect(ProgressStateSchema.safeParse({ items: [{ ...item, titleId: 3 }], hidden: [{ titleId: 3, hiddenAt: null, changedAt: item.changedAt }], now }).success).toBe(true);
    expect(ProgressStateSchema.safeParse({ items: [item], hidden: [], now }).success).toBe(false);
    expect(ProgressStateSchema.safeParse({ items: [], hidden: [] }).success).toBe(false);
    expect(ProgressStateSchema.safeParse({ items: [], hidden: [], now: 'agora' }).success).toBe(false);
  });
});
