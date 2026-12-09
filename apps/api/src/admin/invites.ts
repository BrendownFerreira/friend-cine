import { routes, type Invite } from '@friend-cine/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import type { Actor } from '../actor.js';
import { actorOf } from '../auth/guard.js';
import { INVITE_TTL_MS, newToken, usable } from '../auth/tokens.js';
import type { Tx } from '../catalog/mappers.js';
import { AppError } from '../errors.js';
import { requireAll } from './accounts.js';

const conflict = (message: string) => new AppError('CONFLICT', message, 409);
const notFound = () => new AppError('NOT_FOUND', 'Convite não encontrado', 404);

// sem o token_hash: o mapeador nunca o recebe
const inviteSelect = {
  id: true, email: true, createdAt: true, expiresAt: true, usedAt: true, revokedAt: true,
  role: { select: { id: true, slug: true, name: true } }, creator: { select: { displayName: true } },
} as const;
type InviteRow = {
  id: number; email: string | null; createdAt: Date; expiresAt: Date; usedAt: Date | null; revokedAt: Date | null;
  role: { id: number; slug: string; name: string } | null; creator: { displayName: string } | null;
};

function toInvite(r: InviteRow): Invite {
  const state = r.usedAt ? 'used' : r.revokedAt ? 'revoked' : r.expiresAt <= new Date() ? 'expired' : 'pending';
  return {
    id: r.id, email: r.email ?? '', role: r.role, invitedBy: r.creator?.displayName ?? null, state,
    expiresAt: r.expiresAt.toISOString(), createdAt: r.createdAt.toISOString(), usedAt: r.usedAt?.toISOString() ?? null, revokedAt: r.revokedAt?.toISOString() ?? null,
  };
}

/**
 * Cargo do convite (omitido: o Usuário). Outro cargo pede também accounts.manage, e ninguém convida para cargo com permissão que
 * não tem (requireAll).
 */
async function inviteRole(req: FastifyRequest, tx: Tx, roleId: number | undefined): Promise<{ id: number; name: string }> {
  const select = { id: true, slug: true, name: true, permissions: { select: { permission: true } } } as const;
  const role = await tx.role.findUnique({ where: roleId === undefined ? { slug: 'user' } : { id: roleId }, select });
  if (!role) throw new AppError('NOT_FOUND', 'Cargo não encontrado', 404);
  if (role.slug !== 'user' && !req.account?.permissions.includes('accounts.manage'))
    throw new AppError('FORBIDDEN', 'Convidar para outro cargo pede também a permissão de contas e cargos', 403);
  requireAll(req, role.permissions.map((p) => p.permission));
  return role;
}

async function emailFree(tx: Tx, email: string): Promise<void> {
  if (await tx.account.findUnique({ where: { email }, select: { id: true } })) throw conflict('Já existe uma conta com esse e-mail');
}

/** Revoga o convite pendente do e-mail e cria outro; o token sai só daqui. */
async function issue(tx: Tx, actor: Actor, email: string, roleId: number): Promise<{ invite: Invite; token: string }> {
  const now = new Date();
  await tx.accountToken.updateMany({ where: { kind: 'invite', email, ...usable() }, data: { revokedAt: now } });
  const { token, tokenHash } = newToken();
  const row = await tx.accountToken.create({
    data: { kind: 'invite', email, roleId, tokenHash, createdBy: actor.accountId, createdAt: now, expiresAt: new Date(now.getTime() + INVITE_TTL_MS) },
    select: inviteSelect,
  });
  return { invite: toInvite(row), token };
}

export function inviteRoutes(app: FastifyInstance): void {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const config = { permission: 'invites.manage' } as const;

  typed.get(routes.listInvites.path, { config, schema: { response: { 200: routes.listInvites.response } } }, async () => ({
    items: (await db.accountToken.findMany({ where: { kind: 'invite' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: inviteSelect })).map(toInvite),
  }));

  typed.post(routes.createInvite.path, { config, schema: { body: routes.createInvite.body, response: { 200: routes.createInvite.response } } }, async (req) => {
    const actor = actorOf(req);
    const { email } = req.body;
    return db.$transaction(async (tx) => {
      const role = await inviteRole(req, tx, req.body.roleId);
      await emailFree(tx, email);
      const out = await issue(tx, actor, email, role.id);
      await recordActivity(tx, { actor, entity: 'invite', entityId: out.invite.id, action: 'create', before: null, after: out.invite, summary: `Convite para "${email}" criado (${role.name})` });
      return out;
    });
  });

  typed.post(routes.renewInvite.path, { config, schema: { params: routes.renewInvite.params, response: { 200: routes.renewInvite.response } } }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const row = await tx.accountToken.findFirst({ where: { id: req.params.id, kind: 'invite' }, select: { ...inviteSelect, roleId: true } });
      if (!row?.email) throw notFound();
      if (row.usedAt) throw conflict('Este convite já foi usado');
      await emailFree(tx, row.email);
      // cargo apagado (role_id nulo): não há "o mesmo cargo" para repetir
      if (row.roleId === null) throw new AppError('NOT_FOUND', 'Cargo não encontrado', 404);
      const role = await inviteRole(req, tx, row.roleId);
      const out = await issue(tx, actor, row.email, role.id);
      await recordActivity(tx, { actor, entity: 'invite', entityId: out.invite.id, action: 'create', before: toInvite(row), after: out.invite, summary: `Convite para "${row.email}" gerado de novo` });
      return out;
    });
  });

  typed.delete(routes.revokeInvite.path, { config, schema: { params: routes.revokeInvite.params, response: { 200: routes.revokeInvite.response } } }, async (req) => {
    const actor = actorOf(req);
    const { id } = req.params;
    return db.$transaction(async (tx) => {
      const row = await tx.accountToken.findFirst({ where: { id, kind: 'invite' }, select: inviteSelect });
      if (!row) throw notFound();
      const r = await tx.accountToken.updateMany({ where: { id, ...usable() }, data: { revokedAt: new Date() } });
      if (r.count !== 1) throw conflict('Este convite não está pendente');
      const after = toInvite((await tx.accountToken.findUniqueOrThrow({ where: { id }, select: inviteSelect })));
      await recordActivity(tx, { actor, entity: 'invite', entityId: id, action: 'cancel', before: toInvite(row), after, summary: `Convite para "${row.email}" revogado` });
      return { ok: true as const };
    });
  });
}
