import type { ActivityAction, ActivityEntity } from '@friend-cine/shared';
import { Prisma } from './generated/mysql/client.js';
import type { Actor } from './actor.js';
import type { Db } from './db/index.js';

export interface ActivityInput {
  actor: Actor;
  entity: ActivityEntity;
  entityId: number | null;
  action: ActivityAction;
  before: unknown;
  after: unknown;
  summary: string;
}

// null/undefined viram NULL do banco (não o JSON `null`); o resto passa por JSON para sair sem undefined e sem Date
const json = (v: unknown) => (v === null || v === undefined ? Prisma.DbNull : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

/** Grava a atividade; dentro de `$transaction` passe o `tx`, para entrar na mesma transação da mudança. */
export async function recordActivity(tx: Prisma.TransactionClient | Db, a: ActivityInput): Promise<void> {
  const now = new Date();
  await tx.activity.create({
    data: {
      at: now, actor: a.actor.name, accountId: a.actor.accountId, entity: a.entity, entityId: a.entityId, action: a.action,
      before: json(a.before), after: json(a.after), summary: a.summary, createdAt: now, updatedAt: now,
    },
  });
}
