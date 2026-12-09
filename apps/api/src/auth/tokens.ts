import { randomBytes } from 'node:crypto';
import type { Tx } from '../catalog/mappers.js';
import { hashToken } from './sessions.js';

/** Validade do convite e do link de redefinição, contadas da criação. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
export const RESET_TTL_MS = 24 * 60 * 60_000;

export type TokenKind = 'invite' | 'reset';

/** Token de uso único (32 bytes em base64url, como o da sessão) e o hash que vai para o banco. */
export function newToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

// sem o token_hash: nem sai do banco
const tokenSelect = { id: true, kind: true, email: true, accountId: true, roleId: true, createdBy: true, createdAt: true, expiresAt: true } as const;
export interface AccountTokenRow {
  id: number;
  kind: string;
  email: string | null;
  accountId: number | null;
  roleId: number | null;
  createdBy: number | null;
  createdAt: Date;
  expiresAt: Date;
}

/** Condição de quem ainda vale: nem usado, nem revogado, nem vencido. */
export const usable = () => ({ usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } });

/** O token do tipo pedido, se ainda vale; nulo se não existe, venceu, foi usado ou revogado. */
export async function findUsableToken(db: Tx, kind: TokenKind, token: string): Promise<AccountTokenRow | null> {
  return db.accountToken.findFirst({ where: { tokenHash: hashToken(token), kind, ...usable() }, select: tokenSelect });
}

/** Marca como usado só se ainda vale e só ele: falso quando outro pedido o consumiu antes (dois registros simultâneos). */
export async function consumeToken(tx: Tx, id: number): Promise<boolean> {
  const r = await tx.accountToken.updateMany({ where: { id, ...usable() }, data: { usedAt: new Date() } });
  return r.count === 1;
}
