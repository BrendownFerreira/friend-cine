import { PERMISSIONS } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/password.js';
import { ensureDefaults, resetAdmin } from '../src/auth/seed.js';
import { createSession, readSession } from '../src/auth/sessions.js';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { testDb } from './db.helpers.js';

const abertos: Db[] = [];
afterEach(async () => {
  for (const db of abertos.splice(0)) await db.$disconnect();
});
const novo = async () => {
  const db = await testDb();
  abertos.push(db);
  return db;
};
const padrao = loadConfig({});

const estado = (db: Db) =>
  Promise.all([
    db.role.findMany({ orderBy: { slug: 'asc' }, select: { slug: true, system: true, permissions: { select: { permission: true }, orderBy: { permission: 'asc' } } } }),
    db.account.findMany({ select: { username: true, displayName: true, passwordHash: true, mustChangePassword: true, role: { select: { slug: true } } } }),
  ]);

describe('ensureDefaults', () => {
  it('banco vazio: cargos admin (todas) e user (nenhuma) e a conta admin/admin com troca obrigatória; idempotente', async () => {
    const db = await novo();
    expect(await ensureDefaults(db, padrao)).toEqual({ createdAdmin: true });
    const [roles, contas] = await estado(db);
    expect(roles).toEqual([
      { slug: 'admin', system: true, permissions: [...PERMISSIONS].sort().map((permission) => ({ permission })) },
      { slug: 'user', system: true, permissions: [] },
    ]);
    expect(contas).toMatchObject([{ username: 'admin', displayName: 'admin', mustChangePassword: true, role: { slug: 'admin' } }]);
    expect(await verifyPassword('admin', contas[0]!.passwordHash)).toBe(true);
    expect(await ensureDefaults(db, padrao)).toEqual({ createdAdmin: false });
    expect(await estado(db)).toEqual([roles, contas]);
  });

  it('o admin ganha a permissão que faltar; com alguma conta, não cria o admin', async () => {
    const db = await novo();
    await ensureDefaults(db, loadConfig({ ADMIN_USERNAME: 'Dono', ADMIN_PASSWORD: 'outra-senha' }));
    const [, [conta]] = await estado(db);
    expect(conta).toMatchObject({ username: 'dono' });
    expect(await verifyPassword('outra-senha', conta!.passwordHash)).toBe(true);
    await db.rolePermission.deleteMany({ where: { permission: 'accounts.manage' } });
    await db.account.update({ where: { username: 'dono' }, data: { username: 'renomeado' } });
    await ensureDefaults(db, padrao);
    expect(await db.account.count()).toBe(1);
    expect(await db.rolePermission.count({ where: { role: { slug: 'admin' } } })).toBe(PERMISSIONS.length);
    // a permissão dos convites, a 12ª, chega ao admin de um banco de antes dela
    await db.rolePermission.deleteMany({ where: { permission: 'invites.manage' } });
    await ensureDefaults(db, padrao);
    expect(await db.rolePermission.count({ where: { role: { slug: 'admin' }, permission: 'invites.manage' } })).toBe(1);
  });
});

describe('resetAdmin (npm run admin:repor)', () => {
  it('repõe a senha, religa, devolve o cargo admin, liga a troca e encerra as sessões', async () => {
    const db = await novo();
    await ensureDefaults(db, padrao);
    const user = await db.role.findUniqueOrThrow({ where: { slug: 'user' } });
    const conta = await db.account.update({ where: { username: 'admin' }, data: { passwordHash: 'esquecida', mustChangePassword: false, roleId: user.id } });
    const sessoes = [await createSession(db, conta.id, { ip: null, userAgent: null }), await createSession(db, conta.id, { ip: null, userAgent: null })];
    await db.account.update({ where: { id: conta.id }, data: { disabledAt: new Date() } });

    expect(await resetAdmin(db, padrao)).toEqual({ username: 'admin', revokedSessions: 2 });
    const depois = await db.account.findUniqueOrThrow({ where: { id: conta.id }, include: { role: true } });
    expect(depois).toMatchObject({ mustChangePassword: true, disabledAt: null, role: { slug: 'admin' } });
    expect(await verifyPassword('admin', depois.passwordHash)).toBe(true);
    for (const s of sessoes) expect(await readSession(db, s.token)).toBeNull();
  });

  it('sem a conta, cria; com os cargos faltando, recria', async () => {
    const db = await novo();
    expect(await resetAdmin(db, loadConfig({ ADMIN_USERNAME: 'dono', ADMIN_PASSWORD: 'nova-senha' }))).toEqual({ username: 'dono', revokedSessions: 0 });
    const conta = await db.account.findUniqueOrThrow({ where: { username: 'dono' } });
    expect(conta.mustChangePassword).toBe(true);
    expect(await verifyPassword('nova-senha', conta.passwordHash)).toBe(true);
    expect(await db.role.count()).toBe(2);
  });

  it('ADMIN_USERNAME fora do formato é recusado sem repetir o valor', () => {
    expect(() => loadConfig({ ADMIN_USERNAME: 'com espaço' })).toThrow(/ADMIN_USERNAME/);
    try {
      loadConfig({ ADMIN_USERNAME: 'com espaço', ADMIN_PASSWORD: 'x'.repeat(300) });
    } catch (err) {
      expect(String(err)).not.toContain('com espaço');
      expect(String(err)).not.toContain('x'.repeat(300));
    }
  });
});
