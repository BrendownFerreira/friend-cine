import { PERMISSIONS, accountLabel, routes, type Account, type Role } from '@friend-cine/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { hashPassword } from '../auth/password.js';
import { revokeAccountSessions } from '../auth/sessions.js';
import { RESET_TTL_MS, newToken, usable } from '../auth/tokens.js';
import { orConflict } from '../catalog/conflict.js';
import type { Tx } from '../catalog/mappers.js';
import { AppError } from '../errors.js';

const conflict = (message: string) => new AppError('CONFLICT', message, 409);

/**
 * Sem conta ligada cujo cargo tem accounts.manage, ninguém mais administra contas: roda dentro da transação, depois da
 * mudança, e o erro a desfaz. Cobre desligar, trocar o cargo e tirar a permissão do cargo.
 */
async function keepManager(tx: Tx): Promise<void> {
  const n = await tx.account.count({ where: { disabledAt: null, role: { permissions: { some: { permission: 'accounts.manage' } } } } });
  if (n === 0) throw conflict('Precisa sobrar ao menos uma conta ligada com a permissão de gerenciar contas');
}

/**
 * Ninguém concede nem mexe no que não tem: quem pede precisa ter todas as permissões dadas (as do cargo que atribui, as do
 * cargo da conta em que mexe, as do cargo que cria, edita ou apaga). Sem isso, accounts.manage sozinho chegaria a admin.
 */
export function requireAll(req: FastifyRequest, permissions: readonly string[]): void {
  const has = req.account?.permissions ?? [];
  const missing = PERMISSIONS.filter((p) => permissions.includes(p) && !has.includes(p));
  if (missing.length)
    throw new AppError('FORBIDDEN', `Sua conta não tem todas as permissões envolvidas (falta ${missing.join(', ')}); ninguém concede nem altera o que não tem`, 403);
}

const accountSelect = {
  id: true, username: true, email: true, displayName: true, mustChangePassword: true, disabledAt: true, lastLoginAt: true, createdAt: true,
  role: { select: { id: true, slug: true, name: true } },
} as const;

type AccountRow = Omit<Account, 'disabledAt' | 'lastLoginAt' | 'createdAt'> & { disabledAt: Date | null; lastLoginAt: Date | null; createdAt: Date };
const toAccount = (a: AccountRow): Account => ({
  ...a, disabledAt: a.disabledAt?.toISOString() ?? null, lastLoginAt: a.lastLoginAt?.toISOString() ?? null, createdAt: a.createdAt.toISOString(),
});

async function accountOut(tx: Tx, id: number): Promise<Account> {
  const a = await tx.account.findUnique({ where: { id }, select: accountSelect });
  if (!a) throw new AppError('NOT_FOUND', 'Conta não encontrada', 404);
  return toAccount(a);
}

const roleSelect = { id: true, slug: true, name: true, system: true, permissions: { select: { permission: true } }, _count: { select: { accounts: true } } } as const;
type RoleRow = { id: number; slug: string; name: string; system: boolean; permissions: { permission: string }[]; _count: { accounts: number } };

// permissões na ordem da lista do código; a que saiu dela é ignorada
const toRole = ({ permissions, _count, ...r }: RoleRow): Role => ({
  ...r, permissions: PERMISSIONS.filter((p) => permissions.some((x) => x.permission === p)), accountCount: _count.accounts,
});

async function roleOut(tx: Tx, id: number): Promise<Role> {
  const r = await tx.role.findUnique({ where: { id }, select: roleSelect });
  if (!r) throw new AppError('NOT_FOUND', 'Cargo não encontrado', 404);
  return toRole(r);
}

/** Slug livre a partir do nome ("Curadoria Ágil" → curadoria-agil, -2, -3…). */
async function freeSlug(tx: Tx, name: string): Promise<string> {
  const base = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56) || 'cargo';
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await tx.role.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
}

export function accountRoutes(app: FastifyInstance): void {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const config = { permission: 'accounts.manage' } as const;

  // pelo rótulo (usuário, senão e-mail), como a tela mostra: a ordem do banco poria as contas sem usuário todas antes
  typed.get(routes.listAccounts.path, { config, schema: { response: { 200: routes.listAccounts.response } } }, async () => ({
    items: (await db.account.findMany({ select: accountSelect })).map(toAccount).sort((a, b) => (accountLabel(a) < accountLabel(b) ? -1 : 1)),
  }));

  typed.post(routes.createAccount.path, { config, schema: { body: routes.createAccount.body, response: { 200: routes.createAccount.response } } }, async (req) => {
    const actor = actorOf(req);
    const { username, password, roleId } = req.body;
    const passwordHash = await hashPassword(password); // fora da transação: o scrypt é lento
    return orConflict('Já existe uma conta com esse usuário', () => db.$transaction(async (tx) => {
      requireAll(req, (await roleOut(tx, roleId)).permissions);
      const now = new Date();
      const { id } = await tx.account.create({
        data: { username, displayName: req.body.displayName ?? username, passwordHash, roleId, mustChangePassword: true, createdAt: now, updatedAt: now },
        select: { id: true },
      });
      const after = await accountOut(tx, id);
      await recordActivity(tx, { actor, entity: 'account', entityId: id, action: 'create', before: null, after, summary: `Conta "${username}" criada` });
      return after;
    }));
  });

  typed.patch(routes.updateAccount.path, {
    config, schema: { params: routes.updateAccount.params, body: routes.updateAccount.body, response: { 200: routes.updateAccount.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { id } = req.params;
    const { displayName, roleId, disabled, email } = req.body;
    if (disabled && id === actor.accountId) throw conflict('A sua própria conta não pode ser desligada');
    let turnedOff = false;
    const after = await orConflict('Já existe uma conta com esse e-mail', () => db.$transaction(async (tx) => {
      const before = await accountOut(tx, id);
      requireAll(req, (await roleOut(tx, before.role.id)).permissions);
      if (roleId !== undefined) requireAll(req, (await roleOut(tx, roleId)).permissions);
      const now = new Date();
      turnedOff = disabled === true && !before.disabledAt;
      const turnedOn = disabled === false && !!before.disabledAt;
      await tx.account.update({
        where: { id }, data: { displayName, roleId, email, ...(turnedOff ? { disabledAt: now } : turnedOn ? { disabledAt: null } : {}), updatedAt: now },
      });
      await keepManager(tx);
      const after = await accountOut(tx, id);
      const what = turnedOff ? 'desligada' : turnedOn ? 'ligada' : 'editada';
      await recordActivity(tx, { actor, entity: 'account', entityId: id, action: 'update', before, after, summary: `Conta "${accountLabel(after)}" ${what}` });
      return after;
    }));
    if (turnedOff) await revokeAccountSessions(db, id, undefined, app.mediaGate);
    return after;
  });

  typed.post(routes.resetAccountPassword.path, {
    config, schema: { params: routes.resetAccountPassword.params, body: routes.resetAccountPassword.body, response: { 200: routes.resetAccountPassword.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { id } = req.params;
    // na própria conta a troca pede a senha atual (authPassword): uma sessão roubada não troca a senha sem ela
    if (id === actor.accountId) throw conflict('Para a sua conta, use "Trocar senha"');
    requireAll(req, (await roleOut(db, (await accountOut(db, id)).role.id)).permissions);
    const passwordHash = await hashPassword(req.body.password);
    const after = await db.$transaction(async (tx) => {
      await tx.account.update({ where: { id }, data: { passwordHash, mustChangePassword: true, updatedAt: new Date() } });
      const after = await accountOut(tx, id);
      await recordActivity(tx, { actor, entity: 'account', entityId: id, action: 'update', before: null, after: null, summary: `Senha da conta "${accountLabel(after)}" reposta` });
      return after;
    });
    await revokeAccountSessions(db, id, undefined, app.mediaGate);
    return after;
  });

  typed.post(routes.createResetLink.path, {
    config, schema: { params: routes.createResetLink.params, response: { 200: routes.createResetLink.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { id } = req.params;
    // na própria conta a troca pede a senha atual (authPassword), como em resetAccountPassword
    if (id === actor.accountId) throw conflict('Para a sua conta, use "Trocar senha"');
    return db.$transaction(async (tx) => {
      const conta = await accountOut(tx, id);
      requireAll(req, (await roleOut(tx, conta.role.id)).permissions);
      const now = new Date();
      // um link por conta: o anterior, se ainda vale, deixa de valer
      await tx.accountToken.updateMany({ where: { kind: 'reset', accountId: id, ...usable() }, data: { revokedAt: now } });
      const { token, tokenHash } = newToken();
      const expiresAt = new Date(now.getTime() + RESET_TTL_MS);
      await tx.accountToken.create({ data: { kind: 'reset', email: conta.email, accountId: id, tokenHash, createdBy: actor.accountId, createdAt: now, expiresAt } });
      await recordActivity(tx, { actor, entity: 'account', entityId: id, action: 'update', before: null, after: null, summary: `Link de redefinição gerado para a conta "${accountLabel(conta)}"` });
      return { token, expiresAt: expiresAt.toISOString() };
    });
  });

  typed.delete(routes.endAccountSessions.path, {
    config, schema: { params: routes.endAccountSessions.params, response: { 200: routes.endAccountSessions.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { id } = req.params;
    const conta = await accountOut(db, id);
    requireAll(req, (await roleOut(db, conta.role.id)).permissions);
    const count = await revokeAccountSessions(db, id, id === actor.accountId ? req.account?.sessionId : undefined, app.mediaGate);
    if (count > 0) await recordActivity(db, { actor, entity: 'account', entityId: id, action: 'logout', before: null, after: null, summary: `Sessões da conta "${accountLabel(conta)}" encerradas (${count})` });
    return { count };
  });

  typed.get(routes.listRoles.path, { config, schema: { response: { 200: routes.listRoles.response } } }, async () => ({
    items: (await db.role.findMany({ orderBy: { id: 'asc' }, select: roleSelect })).map(toRole),
  }));

  typed.post(routes.createRole.path, { config, schema: { body: routes.createRole.body, response: { 200: routes.createRole.response } } }, async (req) => {
    const actor = actorOf(req);
    const { name, permissions } = req.body;
    requireAll(req, permissions);
    // o único do slug só choca numa corrida entre dois pedidos com o mesmo nome
    return orConflict('Já existe um cargo com esse nome', () => db.$transaction(async (tx) => {
      const now = new Date();
      const { id } = await tx.role.create({
        data: { slug: await freeSlug(tx, name), name, createdAt: now, updatedAt: now, permissions: { create: [...new Set(permissions)].map((permission) => ({ permission })) } },
        select: { id: true },
      });
      const after = await roleOut(tx, id);
      await recordActivity(tx, { actor, entity: 'role', entityId: id, action: 'create', before: null, after, summary: `Cargo "${name}" criado` });
      return after;
    }));
  });

  typed.patch(routes.updateRole.path, {
    config, schema: { params: routes.updateRole.params, body: routes.updateRole.body, response: { 200: routes.updateRole.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { name, permissions } = req.body;
    return db.$transaction(async (tx) => {
      const before = await roleOut(tx, req.params.id);
      requireAll(req, [...before.permissions, ...(permissions ?? [])]);
      if (before.system && name !== undefined && name !== before.name) throw conflict('Cargo de sistema não se renomeia');
      if (before.slug === 'admin' && permissions && PERMISSIONS.some((p) => !permissions.includes(p))) throw conflict('O cargo admin tem sempre todas as permissões');
      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: before.id } });
        await tx.rolePermission.createMany({ data: [...new Set(permissions)].map((permission) => ({ roleId: before.id, permission })) });
      }
      await tx.role.update({ where: { id: before.id }, data: { name, updatedAt: new Date() } });
      await keepManager(tx);
      const after = await roleOut(tx, before.id);
      await recordActivity(tx, { actor, entity: 'role', entityId: before.id, action: 'update', before, after, summary: `Cargo "${after.name}" editado` });
      return after;
    });
  });

  typed.delete(routes.deleteRole.path, { config, schema: { params: routes.deleteRole.params, response: { 200: routes.deleteRole.response } } }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const before = await roleOut(tx, req.params.id);
      requireAll(req, before.permissions);
      if (before.system) throw conflict('Cargo de sistema não se apaga');
      if (before.accountCount > 0) throw conflict(`Cargo em uso por ${before.accountCount} ${before.accountCount === 1 ? 'conta' : 'contas'}`);
      await tx.role.delete({ where: { id: before.id } });
      await recordActivity(tx, { actor, entity: 'role', entityId: before.id, action: 'delete', before, after: null, summary: `Cargo "${before.name}" apagado` });
      return { ok: true as const };
    });
  });
}
