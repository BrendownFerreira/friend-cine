import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db/index.js';
import { accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

// o registro do código ainda não tem chave: o teste põe duas
vi.mock('@friend-cine/shared', async (importOriginal) => {
  const m = await importOriginal<typeof import('@friend-cine/shared')>();
  const { z } = await import('zod');
  return {
    ...m,
    SETTINGS: {
      'teste.limite': { schema: z.number().int().min(1).max(10), default: 3, description: 'Limite de teste' },
      'teste.ligado': { schema: z.boolean(), default: false, description: 'Chave de teste' },
    },
  };
});

let app: FastifyInstance;
let db: Db;
let dona: TestSession;
beforeEach(async () => {
  ({ app, db } = await makeAuthApp());
  dona = await accountSession(app, db, { username: 'dona', displayName: 'Dona' });
});
afterEach(() => app?.close());

const alterar = (key: string, payload: object) => app.inject({ method: 'PATCH', url: `/api/v1/settings/${key}`, headers: dona.headers, payload });
const listar = async () => (await app.inject({ url: '/api/v1/settings', headers: dona.headers })).json().items;

describe('configurações', () => {
  it('lista as chaves do código com o padrão enquanto nada foi gravado', async () => {
    expect(await listar()).toEqual([
      { key: 'teste.limite', description: 'Limite de teste', value: 3, defaultValue: 3, updatedAt: null, updatedBy: null },
      { key: 'teste.ligado', description: 'Chave de teste', value: false, defaultValue: false, updatedAt: null, updatedBy: null },
    ]);
  });

  it('alterar valida pelo schema da chave, grava quem e quando e a atividade', async () => {
    const res = await alterar('teste.limite', { value: 7 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ key: 'teste.limite', value: 7, defaultValue: 3, updatedBy: 'Dona', updatedAt: expect.any(String) });
    expect((await listar())[0].value).toBe(7);
    expect((await alterar('teste.limite', { value: 8 })).json().value).toBe(8);
    expect(await db.setting.count()).toBe(1);
    for (const value of [11, 'sete', 2.5, null]) {
      const r = await alterar('teste.limite', { value });
      expect(r.statusCode, String(value)).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION');
    }
    expect((await alterar('teste.limite', {})).statusCode).toBe(400);
    expect((await alterar('teste.ligado', { value: true })).json().value).toBe(true);
    const atividade = await db.activity.findMany({ where: { entity: 'setting' }, orderBy: { id: 'asc' } });
    expect(atividade).toMatchObject([
      { action: 'update', actor: 'Dona', accountId: dona.accountId, before: null, after: 7, summary: 'Configuração "teste.limite" alterada' },
      { action: 'update', before: 7, after: 8 },
      { action: 'update', before: null, after: true, summary: 'Configuração "teste.ligado" alterada' },
    ]);
  });

  it('chave fora da lista do código é recusada, inclusive nomes herdados do objeto', async () => {
    for (const key of ['nada', 'constructor', 'toString', '__proto__']) {
      const r = await alterar(key, { value: 1 });
      expect(r.statusCode, key).toBe(404);
      expect(r.json().error.code).toBe('NOT_FOUND');
    }
    expect(await db.setting.count()).toBe(0);
  });

  it('valor gravado que o schema não aceita mais volta ao padrão na lista', async () => {
    await db.setting.create({ data: { key: 'teste.limite', value: 'velho', updatedAt: new Date() } });
    expect((await listar())[0]).toMatchObject({ value: 3 });
  });
});
