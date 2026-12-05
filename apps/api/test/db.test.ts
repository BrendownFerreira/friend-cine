import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { ActivitySchema } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { recordActivity } from '../src/activity.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';

describe('banco', () => {
  it('cria tabelas, migra de forma idempotente e grava atividade', () => {
    const db = openDb(':memory:');
    const tables = db.prepare("select name from sqlite_master where type='table'").all().map((r) => (r as { name: string }).name);
    for (const t of ['titles', 'seasons', 'episodes', 'playables', 'sources', 'versions', 'audio_tracks', 'subtitle_tracks', 'jobs', 'activity', 'incoming_files', 'schema_migrations'])
      expect(tables).toContain(t);
    migrate(db);
    expect(db.prepare('select count(*) c from schema_migrations').get()).toEqual({ c: 1 });
    recordActivity(db, { actor: 'Bruno', entity: 'title', entityId: 1, action: 'create', before: null, after: { name: 'X' }, summary: 'Criou X' });
    expect(db.prepare('select actor, action from activity').get()).toEqual({ actor: 'Bruno', action: 'create' });
  });

  it('a data gravada pela atividade passa no contrato do shared', () => {
    const db = openDb(':memory:');
    recordActivity(db, { actor: 'Bruno', entity: 'title', entityId: 1, action: 'create', before: null, after: { name: 'X' }, summary: 'Criou X' });
    const r = db.prepare('select * from activity').get() as Record<string, string>;
    const parsed = ActivitySchema.safeParse({
      id: Number(r.id), at: r.at, actor: r.actor, entity: r.entity, entityId: Number(r.entity_id), action: r.action,
      before: r.before && JSON.parse(r.before), after: r.after && JSON.parse(r.after), summary: r.summary,
      createdAt: r.created_at, updatedAt: r.updated_at,
    });
    expect(parsed.success).toBe(true);
  });

  it('cascata e únicos', () => {
    const db = openDb(':memory:');
    const t = '2026-01-01T00:00:00.000Z';
    db.prepare("insert into titles (kind,name,created_at,updated_at) values ('movie','F',?,?)").run(t, t);
    db.prepare('insert into playables (title_id,created_at,updated_at) values (1,?,?)').run(t, t);
    expect(() => db.prepare('insert into playables (title_id,created_at,updated_at) values (1,?,?)').run(t, t)).toThrow();
    db.prepare("insert into versions (playable_id,slot,created_at,updated_at) values (1,'720p',?,?)").run(t, t);
    expect(() => db.prepare("insert into versions (playable_id,slot,created_at,updated_at) values (1,'720p',?,?)").run(t, t)).toThrow();
    db.prepare('delete from titles where id = 1').run();
    expect(db.prepare('select count(*) c from versions').get()).toEqual({ c: 0 });
  });
});

describe('config', () => {
  it('aplica padrões e resolve DATA_DIR absoluto', () => {
    const c = loadConfig({});
    expect(c.PORT).toBe(4000);
    expect(c.HW_ENCODER).toBe('auto');
    expect(c.LOG_LEVEL).toBe('info');
    expect(c.TMDB_API_KEY).toBeUndefined();
    expect(c.DATA_DIR).toMatch(/^([a-zA-Z]:)?[\\/]/);
  });
  it('recusa HW_ENCODER inválido', () => {
    expect(() => loadConfig({ HW_ENCODER: 'x' })).toThrow();
  });
});

describe('migrações', () => {
  it('há .sql rastreado pelo git (o .gitignore ignora *.sql)', (ctx) => {
    let files: string;
    try {
      files = execFileSync('git', ['ls-files', 'apps/api/migrations'], { encoding: 'utf8' });
    } catch {
      return ctx.skip();
    }
    if (files === '' && !existsSync('.git')) return ctx.skip();
    expect(files).toMatch(/\.sql$/m);
  });
});
