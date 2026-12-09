import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ActivitySchema, SEMENTE_CATEGORIAS, SEMENTE_GENEROS } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { DERIVADO, FONTE, derivarSchemaSqlite } from '../scripts/gerar-schema-sqlite.js';
import { loadConfig, tmdbCredential } from '../src/config.js';
import { createDb, semSenha, type Db } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';
import { MIGRACOES, novoBancoTeste, testDb } from './db.helpers.js';

const T = new Date('2026-01-01T00:00:00.000Z');
const ts = { createdAt: T, updatedAt: T };
const mysql = process.env.TEST_DB_DRIVER === 'mysql';

const titulo = (db: Db, kind = 'movie', name = 'F') =>
  db.title.create({ data: { kind, name, nameFold: name.toLowerCase(), ...ts } });
const movie = async (db: Db, name = 'F') => {
  const t = (await titulo(db, 'movie', name)).id;
  const p = (await db.playable.create({ data: { titleId: t, ...ts } })).id;
  return { t, p };
};
const source = async (db: Db, playableId: number, role: 'original' | 'custom', slot: string | null, path = 'a.mkv') =>
  (await db.source.create({ data: { playableId, role, slot, path, ...ts } })).id;
const atividade = (db: Db) =>
  db.activity.create({
    data: { at: T, actor: 'Bruno', entity: 'title', entityId: 1, action: 'create', after: { name: 'X' }, summary: 'Criou X', ...ts },
  });

// o SQLite entrega o RAISE do gatilho como violação de chave estrangeira (P2003); a mensagem fica em originalMessage
const motivo = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: { message: string; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } }) =>
      `${e.message} ${e.meta?.driverAdapterError?.cause?.originalMessage ?? ''}`,
  );

const tabelas = async (db: Db) => {
  const rows = mysql
    ? await db.$queryRaw<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = database()`
    : await db.$queryRaw<{ name: string }[]>`select name from sqlite_master where type = 'table'`;
  return rows.map((r) => r.name);
};

describe('banco', () => {
  it('cria tabelas, migra de forma idempotente e grava atividade', async () => {
    const { db: aberto, config } = await novoBancoTeste();
    // migrar roda com o banco fechado, como na partida (o SQLite em WAL aberto trava o CLI)
    await aberto.$disconnect();
    await migrar(config);
    const db = await createDb(config);
    const nomes = await tabelas(db);
    for (const t of ['titles', 'title_genres', 'seasons', 'episodes', 'playables', 'sources', 'versions', 'audio_tracks', 'subtitle_tracks', 'jobs', 'activity', 'incoming_files', 'torrents', 'torrent_files', 'loose_subtitles', 'accounts', 'roles', 'role_permissions', 'sessions', 'settings', 'watch_progress', 'watch_hidden', '_prisma_migrations'])
      expect(nomes).toContain(t);
    const [linha] = await db.$queryRaw<{ c: bigint | number }[]>`select count(*) as c from _prisma_migrations where finished_at is not null`;
    expect(Number(linha?.c)).toBe(MIGRACOES.length);
    await atividade(db);
    expect(await db.activity.findFirst({ select: { actor: true, action: true } })).toEqual({ actor: 'Bruno', action: 'create' });
    await db.$disconnect();
  }, 30_000);

  it('banco de teste começa com a semente de categorias e gêneros da 0004, mesmo depois de um teste mexer nela', async () => {
    const sujo = await testDb();
    await sujo.genreName.updateMany({ where: { lang: 'pt-BR', name: 'Drama' }, data: { name: 'Mexido', nameFold: 'mexido' } });
    await sujo.category.deleteMany({ where: { slug: 'stand-up' } });
    await sujo.$disconnect();
    const db = await testDb();
    expect((await db.category.findMany({ orderBy: { id: 'asc' }, select: { id: true, slug: true, position: true } })))
      .toEqual(SEMENTE_CATEGORIAS.map((c, i) => ({ id: i + 1, slug: c.slug, position: i })));
    const genres = await db.genre.findMany({ orderBy: { id: 'asc' }, select: { id: true, slug: true, parentId: true, names: { where: { lang: 'pt-BR' }, select: { name: true } } } });
    expect(genres.map((g) => [g.id, g.slug, g.names[0]?.name])).toEqual(SEMENTE_GENEROS.map((g, i) => [i + 1, g.slug, g.ptBR]));
    expect(genres.find((g) => g.slug === 'isekai')?.parentId).toBe(SEMENTE_GENEROS.findIndex((g) => g.slug === 'fantasia') + 1);
    expect(await db.genreName.count()).toBe(SEMENTE_GENEROS.length * 2);
    await db.$disconnect();
  });

  it('a data gravada pela atividade passa no contrato do shared', async () => {
    const db = await testDb();
    const r = await atividade(db);
    const parsed = ActivitySchema.safeParse({
      ...r, at: r.at.toISOString(), createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    });
    expect(parsed.success).toBe(true);
    expect(r.before).toBeNull();
    expect(r.after).toEqual({ name: 'X' });
    await db.$disconnect();
  });

  it('cascata e únicos', async () => {
    const db = await testDb();
    const { t, p } = await movie(db);
    await expect(db.playable.create({ data: { titleId: t, ...ts } })).rejects.toThrow(/Unique constraint/);
    await db.version.create({ data: { playableId: p, slot: '720p', ...ts } });
    await expect(db.version.create({ data: { playableId: p, slot: '720p', ...ts } })).rejects.toThrow(/Unique constraint/);
    await db.title.delete({ where: { id: t } });
    expect(await db.version.count()).toBe(0);
    await db.$disconnect();
  });
});

describe('regras de integridade', () => {
  it('só uma fonte original por playable; só uma custom por posição', async () => {
    const db = await testDb();
    const { p } = await movie(db);
    await source(db, p, 'original', null);
    await expect(source(db, p, 'original', null, 'b.mkv')).rejects.toThrow(/Unique constraint/);
    await source(db, p, 'custom', '1080p');
    await expect(source(db, p, 'custom', '1080p', 'c.mkv')).rejects.toThrow(/Unique constraint/);
    await expect(source(db, p, 'custom', '720p', 'd.mkv')).resolves.toBeTypeOf('number');
    await db.$disconnect();
  });

  it('trocar a original = apagar e inserir na mesma transação', async () => {
    const db = await testDb();
    const { p } = await movie(db);
    const old = await source(db, p, 'original', null);
    await db.$transaction(async (tx) => {
      await tx.source.delete({ where: { id: old } });
      await tx.source.create({ data: { playableId: p, role: 'original', path: 'nova.mkv', ...ts } });
    });
    expect(await db.source.findMany({ where: { playableId: p }, select: { path: true } })).toEqual([{ path: 'nova.mkv' }]);
    await db.$disconnect();
  });

  it('versão não aponta para fonte de outro playable', async () => {
    const db = await testDb();
    const a = await movie(db, 'A');
    const b = await movie(db, 'B');
    const sb = await source(db, b.p, 'original', null);
    expect(await motivo(db.version.create({ data: { playableId: a.p, slot: '720p', sourceId: sb, ...ts } }))).toMatch(/outro playable/);
    const sa = await source(db, a.p, 'original', null);
    await db.version.create({ data: { playableId: a.p, slot: '720p', sourceId: sa, ...ts } });
    expect(await motivo(db.version.updateMany({ where: { playableId: a.p }, data: { sourceId: sb } }))).toMatch(/outro playable/);
    await expect(db.version.updateMany({ where: { playableId: a.p }, data: { sourceId: null } })).resolves.toEqual({ count: 1 });
    await db.$disconnect();
  });

  it('apagar a fonte custom deixa a versão off, sem origem, sem hls_dir e sem fonte', async () => {
    const db = await testDb();
    const { p } = await movie(db);
    const s = await source(db, p, 'custom', '1080p');
    await db.version.create({ data: { playableId: p, slot: '1080p', state: 'ready', origin: 'custom', sourceId: s, hlsDir: 'x/1080p', ...ts } });
    await db.source.delete({ where: { id: s } });
    expect(await db.version.findFirst({ where: { slot: '1080p' }, select: { state: true, origin: true, hlsDir: true, sourceId: true } }))
      .toEqual({ state: 'off', origin: null, hlsDir: null, sourceId: null });
    await db.$disconnect();
  });

  it('apagar o título apaga temporadas, episódios, playables e o que pende deles', async () => {
    const db = await testDb();
    const t = (await titulo(db, 'series', 'S')).id;
    const se = (await db.season.create({ data: { titleId: t, number: 1, ...ts } })).id;
    const ep = (await db.episode.create({ data: { seasonId: se, number: 1, ...ts } })).id;
    const p = (await db.playable.create({ data: { titleId: t, episodeId: ep, ...ts } })).id;
    const src = await source(db, p, 'original', null);
    await db.audioTrack.create({ data: { sourceId: src, streamIndex: 0, language: 'por', ...ts } });
    const drama = await db.genre.findUniqueOrThrow({ where: { slug: 'drama' } });
    await db.titleGenre.create({ data: { titleId: t, position: 0, genreId: drama.id } });
    await db.job.create({ data: { kind: 'video', resource: 'gpu', playableId: p, ...ts } });
    await db.title.delete({ where: { id: t } });
    expect([await db.season.count(), await db.episode.count(), await db.playable.count(), await db.source.count(), await db.audioTrack.count(), await db.titleGenre.count()])
      .toEqual([0, 0, 0, 0, 0, 0]);
    // o job sobrevive sem playable (o ciclo de cancelamento é da fila)
    expect(await db.job.findFirst({ select: { playableId: true } })).toEqual({ playableId: null });
    await db.$disconnect();
  });

  it('únicos de temporada e de episódio', async () => {
    const db = await testDb();
    const t = (await titulo(db, 'series', 'S')).id;
    const se = (await db.season.create({ data: { titleId: t, number: 1, ...ts } })).id;
    await expect(db.season.create({ data: { titleId: t, number: 1, ...ts } })).rejects.toThrow(/Unique constraint/);
    await db.episode.create({ data: { seasonId: se, number: 1, ...ts } });
    await expect(db.episode.create({ data: { seasonId: se, number: 1, ...ts } })).rejects.toThrow(/Unique constraint/);
    await db.$disconnect();
  });

  it('jobs: alvo e progresso com CHECK', async () => {
    const db = await testDb();
    const ins = (targetType: string | null, progress: number) =>
      db.job.create({ data: { kind: 'video', resource: 'gpu', targetType, progress, ...ts } });
    await expect(ins('version', 0.5)).resolves.toBeDefined();
    await expect(ins(null, 0)).resolves.toBeDefined();
    await expect(ins('playable', 0)).rejects.toThrow(/jobs_target_type_ck/);
    await expect(ins('version', 1.5)).rejects.toThrow(/jobs_progress_ck/);
    await expect(ins('version', -0.1)).rejects.toThrow(/jobs_progress_ck/);
    await db.$disconnect();
  });

  it('atividade: entidade e ação com CHECK', async () => {
    const db = await testDb();
    const ins = (entity: string, action: string) =>
      db.activity.create({ data: { at: T, actor: 'Ana', entity, action, summary: 's', ...ts } });
    await expect(ins('title', 'create')).resolves.toBeDefined();
    await expect(ins('filme', 'create')).rejects.toThrow(/activity_entity_ck/);
    await expect(ins('title', 'explodir')).rejects.toThrow(/activity_action_ck/);
    await db.$disconnect();
  });

  it('CHECK de valor fixo diferencia caixa: MOVIE e ORIGINAL não valem', async () => {
    const db = await testDb();
    // no MySQL a colação padrão ignora caixa; a regra tem de recusar igual ao SQLite
    await expect(titulo(db, 'MOVIE')).rejects.toThrow(/titles_kind_ck/);
    const { p } = await movie(db);
    await expect(db.source.create({ data: { playableId: p, role: 'ORIGINAL', path: 'a.mkv', ...ts } })).rejects.toThrow(/sources_role(_slot)?_ck/);
    await db.$disconnect();
  });

  it('entrada: sugestão obrigatória e caminho único', async () => {
    const db = await testDb();
    // SQL direto: o cliente recusaria o nulo antes de chegar ao banco, e a regra testada é a do banco
    await expect(db.$executeRaw`insert into incoming_files (path, original_name, suggestion, created_at, updated_at) values ('p1', 'x.mkv', NULL, ${T}, ${T})`)
      .rejects.toThrow(/suggestion/);
    const ins = () => db.incomingFile.create({ data: { path: 'p1', originalName: 'x.mkv', suggestion: {}, ...ts } });
    await ins();
    await expect(ins()).rejects.toThrow(/Unique constraint/);
    await db.$disconnect();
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
  it('DB_DRIVER padrão é sqlite e DB_FILE fica em DATA_DIR/fcine.db', () => {
    const c = loadConfig({});
    expect(c.DB_DRIVER).toBe('sqlite');
    expect(c.DB_FILE).toBe(path.join(c.DATA_DIR, 'fcine.db'));
    expect(c.DB_PORT).toBe(3306);
  });
  it('mysql sem DB_HOST, DB_USER ou DB_NAME é erro que cita a chave que falta', () => {
    const base = { DB_DRIVER: 'mysql', DB_HOST: 'h', DB_USER: 'u', DB_NAME: 'n' };
    expect(() => loadConfig(base)).not.toThrow();
    for (const chave of ['DB_HOST', 'DB_USER', 'DB_NAME'] as const)
      expect(() => loadConfig({ ...base, [chave]: undefined })).toThrow(chave);
  });
  it('erro de configuração do MySQL não mostra a senha', () => {
    let err: unknown;
    try {
      loadConfig({ DB_DRIVER: 'mysql', DB_PASSWORD: 'segredo-xyz' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).not.toContain('segredo-xyz');
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain('segredo-xyz');
  });
});

describe('createDb', () => {
  it('falha de conexão no MySQL não mostra a senha', async () => {
    const config = loadConfig({ DB_DRIVER: 'mysql', DB_HOST: '127.0.0.1', DB_PORT: '1', DB_USER: 'u', DB_PASSWORD: 'segredo-xyz', DB_NAME: 'x' });
    const err = await createDb(config).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/MySQL/);
    expect(String(err)).not.toContain('segredo-xyz');
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain('segredo-xyz');
  }, 30_000);
});

describe('senha fora das mensagens', () => {
  const senha = 'se/gr@do xyz';
  it('semSenha tira a senha crua e a codificada para URL', () => {
    const texto = `mysql://u:${encodeURIComponent(senha)}@h:3306/x recusou ${senha}`;
    const limpo = semSenha(texto, senha);
    expect(limpo).not.toContain(senha);
    expect(limpo).not.toContain(encodeURIComponent(senha));
    expect(limpo).toBe('mysql://u:***@h:3306/x recusou ***');
    expect(semSenha('nada a tirar', undefined)).toBe('nada a tirar');
  });
  it('migrar no MySQL com a porta fechada falha sem mostrar a senha', async () => {
    const config = loadConfig({ DB_DRIVER: 'mysql', DB_HOST: '127.0.0.1', DB_PORT: '1', DB_USER: 'u', DB_PASSWORD: senha, DB_NAME: 'x' });
    const err = await migrar(config).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/Migração do banco \(mysql\) falhou/);
    const tudo = JSON.stringify(err, Object.getOwnPropertyNames(err));
    expect(tudo).not.toContain(senha);
    expect(tudo).not.toContain(encodeURIComponent(senha));
  }, 30_000);
});

describe('esquema', () => {
  it('o derivado do SQLite está em dia com a fonte', () => {
    const esperado = derivarSchemaSqlite(readFileSync(FONTE, 'utf8'));
    expect(readFileSync(DERIVADO, 'utf8').replace(/\r\n/g, '\n')).toBe(esperado);
  });
});

describe('migrações', () => {
  it('há migration.sql rastreado pelo git para os dois bancos', (ctx) => {
    let files: string;
    try {
      files = execFileSync('git', ['ls-files', 'apps/api/prisma'], { encoding: 'utf8' });
    } catch {
      return ctx.skip();
    }
    if (files === '' && !existsSync('.git')) return ctx.skip();
    expect(files).toMatch(/^apps\/api\/prisma\/mysql\/migrations\/[^/]+\/migration\.sql$/m);
    expect(files).toMatch(/^apps\/api\/prisma\/sqlite\/migrations\/[^/]+\/migration\.sql$/m);
  });
});
