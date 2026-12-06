import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { ActivitySchema } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db/index.js';
import { recordActivity } from '../src/activity.js';
import { loadConfig, tmdbCredential } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';

describe('banco', () => {
  it('cria tabelas, migra de forma idempotente e grava atividade', () => {
    const db = openDb(':memory:');
    const tables = db.prepare("select name from sqlite_master where type='table'").all().map((r) => (r as { name: string }).name);
    for (const t of ['titles', 'seasons', 'episodes', 'playables', 'sources', 'versions', 'audio_tracks', 'subtitle_tracks', 'jobs', 'activity', 'incoming_files', 'schema_migrations'])
      expect(tables).toContain(t);
    migrate(db);
    const sqlFiles = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).length;
    expect(db.prepare('select count(*) c from schema_migrations').get()).toEqual({ c: sqlFiles });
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

const T = '2026-01-01T00:00:00.000Z';
const run = (db: Db, sql: string, ...args: unknown[]) => db.prepare(sql).run(...args);
const movie = (db: Db, name = 'F') => {
  const t = Number(run(db, "insert into titles (kind,name,created_at,updated_at) values ('movie',?,?,?)", name, T, T).lastInsertRowid);
  const p = Number(run(db, 'insert into playables (title_id,created_at,updated_at) values (?,?,?)', t, T, T).lastInsertRowid);
  return { t, p };
};
const source = (db: Db, playableId: number, role: 'original' | 'custom', slot: string | null, path = 'a.mkv') =>
  Number(run(db, 'insert into sources (playable_id,role,slot,path,created_at,updated_at) values (?,?,?,?,?,?)', playableId, role, slot, path, T, T).lastInsertRowid);

describe('regras de integridade', () => {
  it('só uma fonte original por playable; só uma custom por posição', () => {
    const db = openDb(':memory:');
    const { p } = movie(db);
    source(db, p, 'original', null);
    expect(() => source(db, p, 'original', null, 'b.mkv')).toThrow(/UNIQUE/);
    source(db, p, 'custom', '1080p');
    expect(() => source(db, p, 'custom', '1080p', 'c.mkv')).toThrow(/UNIQUE/);
    expect(() => source(db, p, 'custom', '720p', 'd.mkv')).not.toThrow();
  });

  it('trocar a original = apagar e inserir na mesma transação', () => {
    const db = openDb(':memory:');
    const { p } = movie(db);
    const old = source(db, p, 'original', null);
    db.transaction(() => {
      run(db, 'delete from sources where id = ?', old);
      source(db, p, 'original', null, 'nova.mkv');
    })();
    expect(db.prepare('select path from sources where playable_id = ?').all(p)).toEqual([{ path: 'nova.mkv' }]);
  });

  it('versão não aponta para fonte de outro playable', () => {
    const db = openDb(':memory:');
    const a = movie(db, 'A');
    const b = movie(db, 'B');
    const sb = source(db, b.p, 'original', null);
    const ins = "insert into versions (playable_id,slot,source_id,created_at,updated_at) values (?,?,?,?,?)";
    expect(() => run(db, ins, a.p, '720p', sb, T, T)).toThrow(/outro playable/);
    const sa = source(db, a.p, 'original', null);
    run(db, ins, a.p, '720p', sa, T, T);
    expect(() => run(db, 'update versions set source_id = ? where playable_id = ?', sb, a.p)).toThrow(/outro playable/);
    expect(() => run(db, 'update versions set source_id = NULL where playable_id = ?', a.p)).not.toThrow();
  });

  it('apagar a fonte custom deixa a versão off, sem origem, sem hls_dir e sem fonte', () => {
    const db = openDb(':memory:');
    const { p } = movie(db);
    const s = source(db, p, 'custom', '1080p');
    run(db, "insert into versions (playable_id,slot,state,origin,source_id,hls_dir,created_at,updated_at) values (?,'1080p','ready','custom',?,'x/1080p',?,?)", p, s, T, T);
    run(db, 'delete from sources where id = ?', s);
    expect(db.prepare("select state, origin, hls_dir, source_id from versions where slot = '1080p'").get())
      .toEqual({ state: 'off', origin: null, hls_dir: null, source_id: null });
  });

  it('apagar o título apaga temporadas, episódios, playables e o que pende deles', () => {
    const db = openDb(':memory:');
    const t = Number(run(db, "insert into titles (kind,name,created_at,updated_at) values ('series','S',?,?)", T, T).lastInsertRowid);
    const se = Number(run(db, 'insert into seasons (title_id,number,created_at,updated_at) values (?,1,?,?)', t, T, T).lastInsertRowid);
    const ep = Number(run(db, 'insert into episodes (season_id,number,created_at,updated_at) values (?,1,?,?)', se, T, T).lastInsertRowid);
    const p = Number(run(db, 'insert into playables (title_id,episode_id,created_at,updated_at) values (?,?,?,?)', t, ep, T, T).lastInsertRowid);
    const src = source(db, p, 'original', null);
    run(db, 'insert into audio_tracks (source_id,stream_index,language,created_at,updated_at) values (?,0,?,?,?)', src, 'por', T, T);
    run(db, "insert into jobs (kind,resource,playable_id,created_at,updated_at) values ('video','gpu',?,?,?)", p, T, T);
    run(db, 'delete from titles where id = ?', t);
    for (const tb of ['seasons', 'episodes', 'playables', 'sources', 'audio_tracks'])
      expect(db.prepare(`select count(*) c from ${tb}`).get()).toEqual({ c: 0 });
    // o job sobrevive sem playable (o ciclo de cancelamento é da fila)
    expect(db.prepare('select playable_id from jobs').get()).toEqual({ playable_id: null });
  });

  it('únicos de temporada e de episódio', () => {
    const db = openDb(':memory:');
    const t = Number(run(db, "insert into titles (kind,name,created_at,updated_at) values ('series','S',?,?)", T, T).lastInsertRowid);
    run(db, 'insert into seasons (title_id,number,created_at,updated_at) values (?,1,?,?)', t, T, T);
    expect(() => run(db, 'insert into seasons (title_id,number,created_at,updated_at) values (?,1,?,?)', t, T, T)).toThrow(/UNIQUE/);
    const se = Number(db.prepare('select id from seasons').pluck().get());
    run(db, 'insert into episodes (season_id,number,created_at,updated_at) values (?,1,?,?)', se, T, T);
    expect(() => run(db, 'insert into episodes (season_id,number,created_at,updated_at) values (?,1,?,?)', se, T, T)).toThrow(/UNIQUE/);
  });

  it('jobs: alvo e progresso com CHECK', () => {
    const db = openDb(':memory:');
    const ins = (target: string | null, progress: number) =>
      run(db, "insert into jobs (kind,resource,target_type,progress,created_at,updated_at) values ('video','gpu',?,?,?,?)", target, progress, T, T);
    expect(() => ins('version', 0.5)).not.toThrow();
    expect(() => ins(null, 0)).not.toThrow();
    expect(() => ins('playable', 0)).toThrow(/CHECK/);
    expect(() => ins('version', 1.5)).toThrow(/CHECK/);
    expect(() => ins('version', -0.1)).toThrow(/CHECK/);
  });

  it('atividade: entidade e ação com CHECK', () => {
    const db = openDb(':memory:');
    const ins = (entity: string, action: string) =>
      run(db, 'insert into activity (at,actor,entity,action,summary,created_at,updated_at) values (?,?,?,?,?,?,?)', T, 'Ana', entity, action, 's', T, T);
    expect(() => ins('title', 'create')).not.toThrow();
    expect(() => ins('filme', 'create')).toThrow(/CHECK/);
    expect(() => ins('title', 'explodir')).toThrow(/CHECK/);
  });

  it('entrada: sugestão obrigatória e caminho único', () => {
    const db = openDb(':memory:');
    const ins = (path: string, suggestion: string | null) =>
      run(db, 'insert into incoming_files (path,original_name,suggestion,created_at,updated_at) values (?,?,?,?,?)', path, 'x.mkv', suggestion, T, T);
    expect(() => ins('p1', null)).toThrow(/NOT NULL/);
    ins('p1', '{}');
    expect(() => ins('p1', '{}')).toThrow(/UNIQUE/);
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
  it('TMDB: o token vale sobre a chave', () => {
    expect(tmdbCredential(loadConfig({ TMDB_API_KEY: 'k' }))).toBe('k');
    expect(tmdbCredential(loadConfig({ TMDB_API_KEY: 'k', TMDB_API_TOKEN: 't' }))).toBe('t');
    expect(tmdbCredential(loadConfig({ TMDB_API_TOKEN: '' }))).toBeUndefined();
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
