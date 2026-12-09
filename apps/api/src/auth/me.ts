import { accountLabel, routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { AppError } from '../errors.js';
import { actorOf, requireSession } from './guard.js';
import { loadAccount, revokeSession } from './sessions.js';

/** A conta vendo e mexendo no que é dela: nome mostrado e aparelhos conectados. Todas pedem sessão (sem `public`). */
export function meRoutes(app: FastifyInstance): void {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  // aberta: nem encerrada nem vencida
  const open = (accountId: number) => ({ accountId, revokedAt: null, expiresAt: { gt: new Date() } });

  typed.patch(routes.authProfile.path, { schema: { body: routes.authProfile.body, response: { 200: routes.authProfile.response } } }, async (req) => {
    const actor = actorOf(req);
    const a = requireSession(req);
    const { displayName } = req.body;
    await db.$transaction(async (tx) => {
      const now = new Date();
      await tx.account.update({ where: { id: a.id }, data: { displayName, updatedAt: now } });
      await recordActivity(tx, {
        actor, entity: 'account', entityId: a.id, action: 'update', before: { displayName: a.displayName }, after: { displayName },
        summary: `Conta "${accountLabel(a)}" editada`,
      });
    });
    return { account: (await loadAccount(db, a.id))! };
  });

  typed.get(routes.listMySessions.path, { schema: { response: { 200: routes.listMySessions.response } } }, async (req) => {
    const a = requireSession(req);
    // o token_hash fica de fora do select: nem chega a sair do banco
    const rows = await db.session.findMany({
      where: open(a.id), orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, ip: true, userAgent: true },
    });
    return {
      items: rows.map((s) => ({
        ...s, createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), expiresAt: s.expiresAt.toISOString(), current: s.id === a.sessionId,
      })),
    };
  });

  typed.delete(routes.endMySession.path, { schema: { params: routes.endMySession.params, response: { 200: routes.endMySession.response } } }, async (req) => {
    const a = requireSession(req);
    // de outra conta, encerrada e inexistente dão a mesma resposta: o id de uma sessão alheia não se descobre por aqui
    const s = await db.session.findFirst({ where: { id: req.params.id, ...open(a.id) }, select: { id: true } });
    if (!s) throw new AppError('NOT_FOUND', 'Sessão não encontrada', 404);
    if (s.id === a.sessionId) throw new AppError('CONFLICT', 'Para esta sessão, use "Sair"', 409);
    await revokeSession(db, s.id, app.mediaGate);
    await recordActivity(db, {
      actor: actorOf(req), entity: 'session', entityId: s.id, action: 'logout', before: null, after: null, summary: `Sessão de "${accountLabel(a)}" encerrada`,
    });
    return { ok: true as const };
  });
}
