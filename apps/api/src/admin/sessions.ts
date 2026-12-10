import { accountLabel, routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf, clearSessionCookie } from '../auth/guard.js';
import { revokeSession } from '../auth/sessions.js';
import { AppError } from '../errors.js';
import { requireAll } from './accounts.js';

export function sessionRoutes(app: FastifyInstance): void {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const config = { permission: 'accounts.manage' } as const;
  // aberta: nem encerrada nem vencida (a de conta desligada já foi encerrada ao desligar)
  const open = () => ({ revokedAt: null, expiresAt: { gt: new Date() } });

  typed.get(routes.listSessions.path, { config, schema: { response: { 200: routes.listSessions.response } } }, async (req) => {
    // o token_hash fica de fora do select: nem chega a sair do banco
    const rows = await db.session.findMany({
      where: open(), orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, ip: true, userAgent: true, account: { select: { id: true, username: true, email: true, displayName: true } } },
    });
    return {
      items: rows.map((s) => ({
        ...s, createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), expiresAt: s.expiresAt.toISOString(), current: s.id === req.account?.sessionId,
      })),
    };
  });

  typed.delete(routes.endSession.path, { config, schema: { params: routes.endSession.params, response: { 200: routes.endSession.response } } }, async (req, reply) => {
    const actor = actorOf(req);
    const s = await db.session.findFirst({ where: { id: req.params.id, ...open() }, select: { id: true, account: { select: { username: true, email: true, role: { select: { permissions: { select: { permission: true } } } } } } } });
    if (!s) throw new AppError('NOT_FOUND', 'Sessão não encontrada', 404);
    requireAll(req, s.account.role.permissions.map((p) => p.permission));
    await revokeSession(db, s.id, app.mediaGate);
    await recordActivity(db, { actor, entity: 'session', entityId: s.id, action: 'logout', before: null, after: null, summary: `Sessão de "${accountLabel(s.account)}" encerrada` });
    if (s.id === req.account?.sessionId) clearSessionCookie(req, reply);
    return { ok: true as const };
  });
}
