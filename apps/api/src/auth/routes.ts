import { SessionAccountSchema, routes, type ActivityAction, type ActivityEntity, type SessionAccount } from '@friend-cine/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import { clearSessionCookie, requestAddress, setSessionCookie } from './guard.js';
import { createLimiter } from './limiter.js';
import { hashPassword, verifyPassword } from './password.js';
import { createSession, loadAccount, readSession, revokeAccountSessions, revokeSession, type ReadSession } from './sessions.js';

const WRONG = 'Usuário ou senha incorretos';

/** Só o contrato: sem o id da sessão nem o vencimento. */
const publicAccount = (a: ReadSession): SessionAccount => SessionAccountSchema.parse(a);

async function record(db: Db, who: { id: number; displayName: string }, entity: ActivityEntity, entityId: number, action: ActivityAction, summary: string) {
  const now = new Date();
  await db.activity.create({
    data: { at: now, actor: who.displayName, accountId: who.id, entity, entityId, action, summary, createdAt: now, updatedAt: now },
  });
}

const USER_MAX_WAIT_MS = 5000;

function tooMany(reply: FastifyReply, waitMs: number): never {
  const s = Math.ceil(waitMs / 1000);
  reply.header('retry-after', String(s));
  throw new AppError('TOO_MANY_REQUESTS', `Muitas tentativas. Tente de novo em ${s < 60 ? `${s} s` : `${Math.ceil(s / 60)} min`}.`, 429);
}

export function authRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const limiter = createLimiter();
  // usuário que não existe também paga um scrypt: o tempo da resposta não diz se a conta existe
  let dummy: Promise<string> | undefined;

  r.post(
    routes.authLogin.path,
    { config: { open: true }, schema: { body: routes.authLogin.body, response: { 200: routes.authLogin.response } } },
    async (req, reply) => {
      const username = req.body.username.toLowerCase();
      const address = requestAddress(req);
      // duas chaves. Endereço: espera até 60 s, e um acerto NÃO a zera (acertar a própria conta não perdoa os palpites nas outras).
      // Usuário: espera de no máximo USER_MAX_WAIT_MS, que segura o palpite vindo de muitos endereços sem deixar um visitante
      // trancar o dono fora errando a senha dele de propósito; o acerto zera.
      const key = `ip:${address}`;
      // fora deste formato nenhuma conta existe; sem isto, variantes que a collation do banco iguala ("ádmin") teriam cada uma a sua chave
      const known = /^[a-z0-9._-]+$/.test(username);
      const userKey = `user:${known ? username : '?'}`;
      const wait = limiter.waitMs(key, userKey);
      if (wait > 0) tooMany(reply, wait);
      if (!limiter.reserve(key)) tooMany(reply, 1000);
      if (!limiter.reserve(userKey)) {
        limiter.release(key);
        tooMany(reply, 1000);
      }
      let conta: { id: number; passwordHash: string; disabledAt: Date | null } | null;
      try {
        conta = known ? await app.db.account.findUnique({ where: { username }, select: { id: true, passwordHash: true, disabledAt: true } }) : null;
        const ok = await verifyPassword(req.body.password, conta?.passwordHash ?? (await (dummy ??= hashPassword('-'))));
        if (!conta || !ok || conta.disabledAt) {
          limiter.fail(key);
          limiter.fail(userKey, USER_MAX_WAIT_MS);
          throw new AppError('UNAUTHORIZED', WRONG, 401);
        }
        limiter.success(userKey);
      } finally {
        limiter.release(key);
        limiter.release(userKey);
      }
      const header = req.headers['user-agent'];
      const { token, expiresAt } = await createSession(app.db, conta.id, { ip: address, userAgent: header ?? null });
      await app.db.account.update({ where: { id: conta.id }, data: { lastLoginAt: new Date() } });
      const s = (await readSession(app.db, token))!;
      await record(app.db, s, 'session', s.sessionId, 'login', `${s.displayName} entrou`);
      setSessionCookie(req, reply, token, expiresAt);
      return { account: publicAccount(s) };
    },
  );

  r.post(routes.authLogout.path, { config: { open: true } }, async (req, reply) => {
    const a = req.account;
    if (a) {
      await revokeSession(app.db, a.sessionId);
      await record(app.db, a, 'session', a.sessionId, 'logout', `${a.displayName} saiu`);
    }
    clearSessionCookie(req, reply);
    return reply.status(204).send();
  });

  r.get(routes.authMe.path, { schema: { response: { 200: routes.authMe.response } } }, (req) => ({
    account: req.account ? publicAccount(req.account) : null,
  }));

  r.post(
    routes.authPassword.path,
    { config: { open: true }, schema: { body: routes.authPassword.body, response: { 200: routes.authPassword.response } } },
    async (req, reply) => {
      const a = req.account;
      if (!a) throw new AppError('UNAUTHORIZED', 'Entre com a sua conta', 401);
      const key = `account:${a.id}`;
      const wait = limiter.waitMs(key);
      if (wait > 0) tooMany(reply, wait);
      // reserva antes do scrypt, como no login: uma rajada simultânea não passa toda pela conferência antes do primeiro erro contar
      if (!limiter.reserve(key)) tooMany(reply, 1000);
      try {
        const { passwordHash } = await app.db.account.findUniqueOrThrow({ where: { id: a.id }, select: { passwordHash: true } });
        if (!(await verifyPassword(req.body.current, passwordHash))) {
          limiter.fail(key);
          throw new AppError('VALIDATION', 'Senha atual incorreta', 400);
        }
        limiter.success(key);
      } finally {
        limiter.release(key);
      }
      if (req.body.next === req.body.current) throw new AppError('VALIDATION', 'A senha nova precisa ser diferente da atual', 400);
      const now = new Date();
      await app.db.account.update({ where: { id: a.id }, data: { passwordHash: await hashPassword(req.body.next), mustChangePassword: false, updatedAt: now } });
      await revokeAccountSessions(app.db, a.id, a.sessionId);
      await record(app.db, a, 'account', a.id, 'update', `${a.displayName} trocou a senha`);
      return { account: (await loadAccount(app.db, a.id))! };
    },
  );
}
