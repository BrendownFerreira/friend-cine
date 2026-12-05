import type { ActivityAction, ActivityEntity } from '@friend-cine/shared';
import type { Db } from './db/index.js';

export interface ActivityInput {
  actor: string;
  entity: ActivityEntity;
  entityId: number | null;
  action: ActivityAction;
  before: unknown;
  after: unknown;
  summary: string;
}

const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));

export function recordActivity(db: Db, a: ActivityInput): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO activity (at, actor, entity, entity_id, action, before, after, summary, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(now, a.actor, a.entity, a.entityId, a.action, json(a.before), json(a.after), a.summary, now, now);
}
