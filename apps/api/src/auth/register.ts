import { INVITE_INVALID, PERMISSIONS, RESET_INVALID, accountLabel, routes } from '@friend-cine/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { isUniqueViolation, isWriteConflict } from '../catalog/conflict.js';
import type { Tx } from '../catalog/mappers.js';
import { AppError } from '../errors.js';
import { requestAddress, setSessionCookie } from './guard.js';
import { tooMany, type Limiter } from './limiter.js';
import { hashPassword } from './password.js';
import { createSession, loadAccount, revokeAccountSessions } from './sessions.js';
import { consumeToken, findUsableToken, usable, type TokenKind } from './tokens.js';

/**
 * Quem criou o token ainda existe, está ligado, ainda tem a permissão de gerar esse tipo de token e tem todas as permissões do
 * cargo (que pode ter mudado depois do token). É a regra da criação (inviteRole, createResetLink), refeita na hora do uso.
 */
async function creatorCovers(tx: Tx, kind: TokenKind, createdBy: number | null, roleId: number): Promise<boolean> {
  if (createdBy === null) return false;
  const creator = await tx.account.findUnique({ where: { id: createdBy }, select: { disabledAt: true, roleId: true } });
  if (!creator || creator.disabledAt) return false;
  const role = await tx.role.findUnique({ where: { id: roleId }, select: { slug: true, permissions: { select: { permission: true } } } });
  if (!role) return false;
  const has = new Set((await tx.rolePermission.findMany({ where: { roleId: creator.roleId }, select: { permission: true } })).map((p) => p.permission));
  // só as da lista do código: a que saiu dela é ignorada, como em toda conferência de permissão
  const needed: string[] = role.permissions.map((p) => p.permission).filter((p) => (PERMISSIONS as readonly string[]).includes(p));
  if (kind === 'reset') needed.push('accounts.manage');
  else needed.push('invites.manage', ...(role.slug === 'user' ? [] : ['accounts.manage']));
  return needed.every((p) => has.has(p));
}

/** Convite que ainda vale para virar conta: o token vale, o e-mail não virou conta, o cargo existe e quem convidou ainda o cobre. */
async function usableInvite(tx: Tx, token: string): Promise<{ id: number; email: string; roleId: number } | null> {
  const t = await findUsableToken(tx, 'invite', token);
  if (!t?.email || t.roleId === null) return null;
  if (await tx.account.findUnique({ where: { email: t.email }, select: { id: true } })) return null;
  if (!(await creatorCovers(tx, 'invite', t.createdBy, t.roleId))) return null;
  return { id: t.id, email: t.email, roleId: t.roleId };
}

/** Link de redefinição que ainda vale, de conta que existe e está ligada, e cujo cargo de agora quem gerou o link ainda cobre. */
async function usableReset(tx: Tx, token: string) {
  const t = await findUsableToken(tx, 'reset', token);
  if (t?.accountId == null) return null;
  const account = await tx.account.findUnique({ where: { id: t.accountId }, select: { id: true, username: true, email: true, displayName: true, disabledAt: true, roleId: true } });
  if (!account || account.disabledAt || !(await creatorCovers(tx, 'reset', t.createdBy, account.roleId))) return null;
  return { tokenId: t.id, account };
}

/** Rotas públicas do convite e da redefinição; `limiter` é o do login (chave `ip:<endereço>`). */
export function registerRoutes(app: FastifyInstance, limiter: Limiter): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const config = { public: true } as const;

  /**
   * Limite por endereço, como o login: reserva antes do trabalho, e toda falha conta (o acerto não zera). `work` devolve nulo para
   * "não vale"; a escrita que perde a corrida (e-mail que virou conta, convite consumido por outro pedido) também. A resposta de
   * inválido é sempre a mesma.
   */
  async function limited<T>(req: FastifyRequest, reply: FastifyReply, invalid: string, work: () => Promise<T | null>): Promise<T> {
    const key = `ip:${requestAddress(req)}`;
    const wait = limiter.waitMs(key);
    if (wait > 0) tooMany(reply, wait);
    if (!limiter.reserve(key)) tooMany(reply, 1000);
    try {
      let out: T | null;
      try {
        out = await work();
      } catch (err) {
        if (!isUniqueViolation(err) && !isWriteConflict(err)) throw err;
        out = null;
      }
      if (out === null) {
        limiter.fail(key);
        throw new AppError('NOT_FOUND', invalid, 404);
      }
      return out;
    } finally {
      limiter.release(key);
    }
  }

  r.post(routes.inviteCheck.path, { config, schema: { body: routes.inviteCheck.body, response: { 200: routes.inviteCheck.response } } }, (req, reply) =>
    limited(req, reply, INVITE_INVALID, async () => {
      const t = await usableInvite(app.db, req.body.token);
      return t && { email: t.email };
    }),
  );

  r.post(routes.authRegister.path, { config, schema: { body: routes.authRegister.body, response: { 200: routes.authRegister.response } } }, async (req, reply) => {
    const accountId = await limited(req, reply, INVITE_INVALID, async () => {
      const passwordHash = await hashPassword(req.body.password); // fora da transação: o scrypt é lento
      return app.db.$transaction(async (tx) => {
        const t = await usableInvite(tx, req.body.token);
        // a atualização condicional decide entre dois registros simultâneos: só um muda a linha
        if (!t || !(await consumeToken(tx, t.id))) return null;
        const now = new Date();
        const displayName = t.email.slice(0, t.email.indexOf('@')).slice(0, 32);
        const { id } = await tx.account.create({
          data: { email: t.email, username: null, displayName, passwordHash, roleId: t.roleId, mustChangePassword: false, lastLoginAt: now, createdAt: now, updatedAt: now },
          select: { id: true },
        });
        await recordActivity(tx, { actor: { name: displayName, accountId: id }, entity: 'account', entityId: id, action: 'create', before: null, after: null, summary: `Conta "${t.email}" criada pelo convite` });
        return id;
      });
    });
    // como o login: a sessão nova é da conta criada, mesmo com o cookie de outra conta no pedido
    const { token, expiresAt } = await createSession(app.db, accountId, { ip: requestAddress(req), userAgent: req.headers['user-agent'] ?? null });
    setSessionCookie(req, reply, token, expiresAt);
    return { account: (await loadAccount(app.db, accountId))! };
  });

  r.post(routes.resetCheck.path, { config, schema: { body: routes.resetCheck.body, response: { 200: routes.resetCheck.response } } }, (req, reply) =>
    limited(req, reply, RESET_INVALID, async () => {
      const v = await usableReset(app.db, req.body.token);
      return v && { account: accountLabel(v.account) };
    }),
  );

  r.post(routes.authReset.path, { config, schema: { body: routes.authReset.body, response: { 200: routes.authReset.response } } }, async (req, reply) => {
    const accountId = await limited(req, reply, RESET_INVALID, async () => {
      const passwordHash = await hashPassword(req.body.password);
      return app.db.$transaction(async (tx) => {
        const v = await usableReset(tx, req.body.token);
        if (!v || !(await consumeToken(tx, v.tokenId))) return null;
        const { id } = v.account;
        const now = new Date();
        await tx.account.update({ where: { id }, data: { passwordHash, mustChangePassword: false, updatedAt: now } });
        await tx.accountToken.updateMany({ where: { kind: 'reset', accountId: id, ...usable() }, data: { revokedAt: now } });
        await recordActivity(tx, { actor: { name: v.account.displayName, accountId: id }, entity: 'account', entityId: id, action: 'update', before: null, after: null, summary: `Senha da conta "${accountLabel(v.account)}" redefinida pelo link` });
        return id;
      });
    });
    await revokeAccountSessions(app.db, accountId, undefined, app.mediaGate);
    return { ok: true as const };
  });
}
