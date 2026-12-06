import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copiaNaPartida, copiarSqliteAntigo } from '../src/db/copiar.js';
import type { Db } from '../src/db/index.js';
import { AppError } from '../src/errors.js';
import { novoBancoTeste } from './db.helpers.js';

const FIXTURE = new URL('./fixtures/sqlite-antigo/', import.meta.url);
const T1 = '2025-03-04T05:06:07.890Z';
const T2 = '2025-11-12T13:14:15.160Z';
const pastas: string[] = [];
const abertos: Db[] = [];

afterEach(async () => {
  for (const db of abertos.splice(0)) await db.$disconnect();
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true, maxRetries: 5 });
});

/** SQLite antigo criado com os .sql de antes do Prisma e semeado; `extra` roda no fim (linha inválida etc.). */
function sqliteAntigo(extra = ''): { arquivo: string; pasta: string } {
  const pasta = mkdtempSync(path.join(tmpdir(), 'fcine-antigo-'));
  pastas.push(pasta);
  const arquivo = path.join(pasta, 'friend-cine.db');
  const a = new Database(arquivo);
  for (const f of ['001_initial.sql', '020_midia_fila_e_miniaturas.sql']) a.exec(readFileSync(new URL(f, FIXTURE), 'utf8'));
  // ids com buracos, para provar que são preservados e não renumerados
  a.exec(`
    INSERT INTO titles VALUES (3,'movie','Ação Final','Final Action',2020,'ov','p.jpg','b.jpg','["Ação","Drama"]',10,'movie',120,'${T1}','${T2}');
    INSERT INTO titles VALUES (7,'series','Série É',NULL,NULL,NULL,NULL,NULL,'[]',NULL,NULL,NULL,'${T1}','${T1}');
    INSERT INTO seasons VALUES (4,7,1,'T1',NULL,NULL,'${T1}','${T1}');
    INSERT INTO episodes VALUES (9,4,2,'E2',NULL,NULL,'2024-05-06','${T1}','${T1}');
    INSERT INTO playables VALUES (5,3,NULL,'${T1}','${T1}');
    INSERT INTO playables VALUES (6,7,9,'${T1}','${T1}');
    INSERT INTO sources (id,playable_id,role,slot,path,size,probe,duration,video_codec,width,height,pix_fmt,hdr,created_at,updated_at,thumbs_vtt_path)
      VALUES (11,5,'original',NULL,'o/a.mkv',5000000000,'{"streams":[{"i":0}]}',7200.5,'hevc',3840,2160,'yuv420p10le',1,'${T1}','${T2}','t.vtt');
    INSERT INTO sources (id,playable_id,role,slot,path,created_at,updated_at) VALUES (12,5,'custom','720p','c/b.mp4','${T1}','${T1}');
    INSERT INTO versions (id,playable_id,slot,state,origin,source_id,hls_dir,peak_bitrate,created_at,updated_at)
      VALUES (21,5,'original','ready','passthrough',11,'h/o',900,'${T1}','${T1}');
    INSERT INTO versions (id,playable_id,slot,state,origin,source_id,created_at,updated_at) VALUES (22,5,'720p','ready','custom',12,'${T1}','${T1}');
    INSERT INTO audio_tracks (id,source_id,stream_index,language,label,is_original,created_at,updated_at) VALUES (31,11,1,'por','PT',1,'${T1}','${T1}');
    INSERT INTO subtitle_tracks (id,source_id,stream_index,language,forced,created_at,updated_at) VALUES (41,11,3,'eng',1,'${T1}','${T1}');
    INSERT INTO jobs (id,kind,resource,state,progress,payload,attempts,started_at,finished_at,target_type,target_id,playable_id,created_at,updated_at,priority)
      VALUES (51,'video','gpu','done',1,'{"slot":"original"}',2,'${T1}','${T2}','version',21,5,'${T1}','${T2}',3);
    INSERT INTO jobs (id,kind,resource,state,payload,created_at,updated_at) VALUES (52,'probe','io','queued',NULL,'${T1}','${T1}');
    INSERT INTO activity VALUES (61,'${T2}','Bruno','title',3,'create',NULL,'{"name":"Ação Final"}','Criou','${T2}','${T2}');
    INSERT INTO incoming_files VALUES (71,'x/y.mkv','y.mkv',10,'movie','{}','${T1}','${T1}');
    ${extra}
  `);
  a.close();
  return { arquivo, pasta };
}

const VAZIO = { titles: 0, title_genres: 0, seasons: 0, episodes: 0, playables: 0, sources: 0, versions: 0, audio_tracks: 0, subtitle_tracks: 0, jobs: 0, activity: 0 };
const contar = async (db: Db) => ({
  titles: await db.title.count(), title_genres: await db.titleGenre.count(), seasons: await db.season.count(),
  episodes: await db.episode.count(), playables: await db.playable.count(), sources: await db.source.count(),
  versions: await db.version.count(), audio_tracks: await db.audioTrack.count(), subtitle_tracks: await db.subtitleTrack.count(),
  jobs: await db.job.count(), activity: await db.activity.count(),
});
const destino = async () => {
  const r = await novoBancoTeste();
  abertos.push(r.db);
  return r;
};
const ts = { createdAt: new Date(T1), updatedAt: new Date(T1) };
const entrada = (db: Db) => db.incomingFile.create({ data: { path: 'novo/z.mkv', originalName: 'z.mkv', suggestion: {}, ...ts } });
const ids = async (db: Db) => ({
  titles: (await db.title.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((r) => r.id),
  seasons: (await db.season.findMany({ select: { id: true } })).map((r) => r.id),
  episodes: (await db.episode.findMany({ select: { id: true } })).map((r) => r.id),
  playables: (await db.playable.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((r) => r.id),
  sources: (await db.source.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((r) => r.id),
  versions: (await db.version.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((r) => r.id),
  audio_tracks: (await db.audioTrack.findMany({ select: { id: true } })).map((r) => r.id),
  subtitle_tracks: (await db.subtitleTrack.findMany({ select: { id: true } })).map((r) => r.id),
  jobs: (await db.job.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((r) => r.id),
  activity: (await db.activity.findMany({ select: { id: true } })).map((r) => r.id),
});

describe('cópia do SQLite antigo', () => {
  it('cópia: leva títulos, gêneros, temporadas, episódios, fontes, versões, faixas, jobs e atividade com os mesmos ids', async () => {
    const { db } = await destino();
    await copiarSqliteAntigo(sqliteAntigo().arquivo, db);
    expect(await ids(db)).toEqual({
      titles: [3, 7], seasons: [4], episodes: [9], playables: [5, 6], sources: [11, 12], versions: [21, 22],
      audio_tracks: [31], subtitle_tracks: [41], jobs: [51, 52], activity: [61],
    });
    const genres = await db.titleGenre.findMany({ where: { titleId: 3 }, orderBy: { position: 'asc' }, select: { name: true } });
    expect(genres.map((g) => g.name)).toEqual(['Ação', 'Drama']);
    const s = await db.source.findUniqueOrThrow({ where: { id: 11 } });
    expect(s).toMatchObject({ size: 5_000_000_000n, probe: { streams: [{ i: 0 }] }, duration: 7200.5, hdr: 1, thumbsVttPath: 't.vtt', previewPath: null });
    expect(await db.version.findUniqueOrThrow({ where: { id: 21 } })).toMatchObject({ sourceId: 11, peakBitrate: 900, hlsDir: 'h/o' });
    expect(await db.job.findUniqueOrThrow({ where: { id: 51 } })).toMatchObject({ payload: { slot: 'original' }, priority: 3, attempts: 2, targetId: 21, playableId: 5 });
    expect(await db.job.findUniqueOrThrow({ where: { id: 52 } })).toMatchObject({ payload: null, priority: 0, startedAt: null });
    expect(await db.activity.findUniqueOrThrow({ where: { id: 61 } })).toMatchObject({ before: null, after: { name: 'Ação Final' }, entityId: 3 });
    expect(await db.episode.findUniqueOrThrow({ where: { id: 9 } })).toMatchObject({ airDate: '2024-05-06', number: 2, seasonId: 4 });
    // ids novos continuam depois dos copiados
    const t = await db.title.create({ data: { kind: 'movie', name: 'N', nameFold: 'n', ...ts } });
    expect(t.id).toBeGreaterThan(7);
    const j = await db.job.create({ data: { kind: 'probe', resource: 'io', ...ts } });
    expect(j.id).toBeGreaterThan(52);
  }, 30_000);

  it('cópia: contagens de origem e destino batem por tabela', async () => {
    const { db } = await destino();
    const c = await copiarSqliteAntigo(sqliteAntigo().arquivo, db);
    const esperado = { titles: 2, title_genres: 2, seasons: 1, episodes: 1, playables: 2, sources: 2, versions: 2, audio_tracks: 1, subtitle_tracks: 1, jobs: 2, activity: 1 };
    expect(c).toEqual(Object.fromEntries(Object.entries(esperado).map(([k, n]) => [k, { origem: n, destino: n }])));
    expect(await contar(db)).toEqual(esperado);
  }, 30_000);

  it('cópia: destino com dados → recusa e não grava nada', async () => {
    const { db } = await destino();
    await db.title.create({ data: { kind: 'movie', name: 'Já aqui', nameFold: 'ja aqui', ...ts } });
    await entrada(db);
    const err = await copiarSqliteAntigo(sqliteAntigo().arquivo, db).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(await contar(db)).toEqual({ ...VAZIO, titles: 1 });
    expect(await db.incomingFile.count()).toBe(1);
  }, 30_000);

  it('cópia: falha no meio → destino continua vazio', async () => {
    const { db } = await destino();
    await entrada(db);
    // faixa de legenda de uma fonte que não existe: o antigo aceita com as chaves desligadas, o novo recusa no
    // penúltimo passo, depois de títulos, fontes e versões já gravados na transação
    const { arquivo } = sqliteAntigo(`PRAGMA foreign_keys = OFF;
      INSERT INTO subtitle_tracks (id,source_id,stream_index,language,created_at,updated_at) VALUES (42,999,4,'spa','${T1}','${T1}');`);
    await expect(copiarSqliteAntigo(arquivo, db)).rejects.toThrow();
    expect(await contar(db)).toEqual(VAZIO);
    expect(await db.incomingFile.count()).toBe(1);
  }, 30_000);

  it('cópia: incoming_files não é copiada e é esvaziada', async () => {
    const { db } = await destino();
    await entrada(db);
    const c = await copiarSqliteAntigo(sqliteAntigo().arquivo, db);
    expect(c).not.toHaveProperty('incoming_files');
    expect(await db.incomingFile.count()).toBe(0);
  }, 30_000);

  it('cópia: name_fold preenchido e datas ISO viram DateTime iguais', async () => {
    const { db } = await destino();
    await copiarSqliteAntigo(sqliteAntigo().arquivo, db);
    const t = await db.title.findUniqueOrThrow({ where: { id: 3 } });
    expect(t).toMatchObject({ name: 'Ação Final', nameFold: 'acao final', originalNameFold: 'final action' });
    expect(t.createdAt.toISOString()).toBe(T1);
    expect(t.updatedAt.toISOString()).toBe(T2);
    expect(await db.title.findUniqueOrThrow({ where: { id: 7 } })).toMatchObject({ nameFold: 'serie e', originalNameFold: null });
    const j = await db.job.findUniqueOrThrow({ where: { id: 51 } });
    expect([j.startedAt?.toISOString(), j.finishedAt?.toISOString()]).toEqual([T1, T2]);
    expect((await db.activity.findUniqueOrThrow({ where: { id: 61 } })).at.toISOString()).toBe(T2);
  }, 30_000);

  it('partida: SQLite antigo presente e banco novo vazio → cópia automática; banco novo com dados → não copia', async () => {
    const { db, config } = await destino();
    const { pasta } = sqliteAntigo();
    const log = { log: vi.fn(), warn: vi.fn() };
    const c = await copiaNaPartida({ ...config, DATA_DIR: pasta }, db, log);
    if (config.DB_DRIVER === 'mysql') {
      // no MySQL a partida só avisa: a cópia é pelo comando
      expect(c).toBeNull();
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('npm run db:copiar'));
      expect(await contar(db)).toEqual(VAZIO);
      return;
    }
    expect(c?.titles).toEqual({ origem: 2, destino: 2 });
    expect((await contar(db)).titles).toBe(2);
    // segunda partida: o banco já tem dados, não copia de novo (nada duplicado)
    expect(await copiaNaPartida({ ...config, DATA_DIR: pasta }, db, log)).toBeNull();
    expect((await contar(db)).titles).toBe(2);
    // sem o antigo: nada a fazer
    const vazio = await destino();
    expect(await copiaNaPartida({ ...vazio.config, DATA_DIR: path.join(pasta, 'nada') }, vazio.db, log)).toBeNull();
  }, 30_000);
});
