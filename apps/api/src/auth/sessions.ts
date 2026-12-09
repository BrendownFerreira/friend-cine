import { createHash, randomBytes } from 'node:crypto';
import { PERMISSIONS, type SessionAccount } from '@friend-cine/shared';
import type { Db } from '../db/index.js';

/** 30 dias, renovados pelo uso. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
/** A renovação grava no banco no máximo a cada 5 minutos. */
const RENEW_EVERY_MS = 5 * 60_000;

/** O banco guarda só isto: quem lê o banco não tem o token do cookie. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface SessionMeta {
  ip: string | null;
  userAgent: string | null;
}

/** Sessão lida do cookie: a conta e, quando renovou, o vencimento novo (o cookie é regravado). */
export type ReadSession = SessionAccount & { sessionId: number; renewedUntil: Date | null };

export async function createSession(db: Db, accountId: number, meta: SessionMeta): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  // as vencidas da conta saem aqui: sem isso a tabela só cresce
  await db.session.deleteMany({ where: { accountId, expiresAt: { lt: now } } });
  await db.session.create({
    data: {
      accountId, tokenHash: hashToken(token), createdAt: now, lastSeenAt: now, expiresAt,
      ip: meta.ip?.slice(0, 64) ?? null, userAgent: meta.userAgent?.slice(0, 255) ?? null,
    },
  });
  return { token, expiresAt };
}

const accountSelect = {
  id: true, username: true, email: true, displayName: true, mustChangePassword: true, disabledAt: true,
  role: { select: { id: true, slug: true, name: true, permissions: { select: { permission: true } } } },
} as const;

type AccountRow = {
  id: number; username: string | null; email: string | null; displayName: string; mustChangePassword: boolean;
  role: { id: number; slug: string; name: string; permissions: { permission: string }[] };
};

/** Linha do banco → contrato; permissões na ordem da lista do código, e a que saiu dela é ignorada. */
function toSessionAccount(a: AccountRow): SessionAccount {
  const has = new Set(a.role.permissions.map((p) => p.permission));
  return {
    id: a.id, username: a.username, email: a.email, displayName: a.displayName, mustChangePassword: a.mustChangePassword,
    role: { id: a.role.id, slug: a.role.slug, name: a.role.name }, permissions: PERMISSIONS.filter((p) => has.has(p)),
  };
}

/** Conta no formato do contrato, ou nula se não existe. */
export async function loadAccount(db: Db, accountId: number): Promise<SessionAccount | null> {
  const a = await db.account.findUnique({ where: { id: accountId }, select: accountSelect });
  return a ? toSessionAccount(a) : null;
}

/** Nula se o token não existe, venceu, foi encerrado ou a conta está desligada. Renova pelo uso (no máximo a cada 5 min). */
export async function readSession(db: Db, token: string): Promise<ReadSession | null> {
  const s = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true, lastSeenAt: true, expiresAt: true, revokedAt: true, account: { select: accountSelect } } });
  const now = new Date();
  if (!s || s.revokedAt || s.expiresAt <= now || s.account.disabledAt) return null;
  let renewedUntil: Date | null = null;
  if (now.getTime() - s.lastSeenAt.getTime() >= RENEW_EVERY_MS) {
    renewedUntil = new Date(now.getTime() + SESSION_TTL_MS);
    // só se ninguém a encerrou entre a leitura e aqui
    await db.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { lastSeenAt: now, expiresAt: renewedUntil } });
  }
  return { ...toSessionAccount(s.account), sessionId: s.id, renewedUntil };
}

/**
 * Quem avisa o servidor de mídia (o portão, `MediaGate`): os links de vídeo dessas sessões deixam de abrir. Nunca lança: a
 * falha fica devida e vai no reenvio (o banco é a fila), então sair e desligar a conta não dependem do Go.
 * Sessão que vence por tempo não passa por aqui, nem precisa: o link vale no máximo a duração + 1 h de arredondamento
 * (teto de 30 dias - 2 h - 5 min, mediaserver/config.ts: a outra hora é a folga da revogação), e a sessão, quando o link sai, vale ainda ao menos 30 dias - 5 min
 * (renovada pelo uso no máximo a cada 5 min): o link vence antes dela.
 */
export interface SessionRevoker {
  revoke(sessionIds: number[]): Promise<void>;
}

export async function revokeSession(db: Db, sessionId: number, media?: SessionRevoker): Promise<void> {
  const r = await db.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count) await media?.revoke([sessionId]);
}

/** Encerra as sessões abertas da conta, menos `exceptSessionId` (a de quem trocou a senha). */
export async function revokeAccountSessions(db: Db, accountId: number, exceptSessionId?: number, media?: SessionRevoker): Promise<number> {
  // todo caminho que derruba as sessões (senha trocada ou reposta, conta desligada) mata também o link de redefinição pendente
  await db.accountToken.updateMany({ where: { kind: 'reset', accountId, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  const open = await db.session.findMany({
    where: { accountId, revokedAt: null, ...(exceptSessionId === undefined ? {} : { id: { not: exceptSessionId } }) },
    select: { id: true },
  });
  const ids = open.map((s) => s.id);
  if (!ids.length) return 0;
  // revokedAt: null de novo: a que outro pedido encerrou entre a leitura e aqui não é contada duas vezes
  const r = await db.session.updateMany({ where: { id: { in: ids }, revokedAt: null }, data: { revokedAt: new Date() } });
  await media?.revoke(ids);
  return r.count;
}
