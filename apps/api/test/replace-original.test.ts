import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { Db } from '../src/db/index.js';
import { createServer, type Server } from '../src/server.js';
import { drain, makeClip, mediaDb, seed } from './media/fixtures.js';

const open: { server: Server; db: Db; dir: string }[] = [];
afterEach(async () => {
  for (const { server, db, dir } of open.splice(0)) {
    await server.app.close();
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

const b64 = (s: string) => Buffer.from(s).toString('base64');

it('trocar a original com a 720p gerando: depois do probe da nova, a 720p é gerada de novo', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fc-troca-'));
  const dataDir = path.join(dir, 'data');
  const { db, config } = await mediaDb(dataDir);
  const server = await createServer({ config, db, encoder: 'cpu', scanIntervalMs: 0 });
  open.push({ server, db, dir });
  const { app, media } = server;
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const headers = { [ACTOR_HEADER]: encodeActor('Ana') };

  // original longa (a 720p demora a gerar) guardada onde o catálogo guarda
  const { playableId, sourceId } = await seed(db, makeClip(dir, 'velha.mkv', 1920, 1080, 40));
  const rel = `originals/${playableId}/${sourceId}.mkv`;
  mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
  copyFileSync(path.join(dir, 'velha.mkv'), path.join(dataDir, rel));
  await db.source.update({ where: { id: sourceId }, data: { path: rel } });
  await media.sourceAdded(sourceId);
  await drain(db, media.queue);

  const act = await app.inject({ method: 'POST', url: `/api/v1/playables/${playableId}/versions/720p/activate`, headers });
  expect(act.statusCode).toBe(200);
  const v720 = { playableId_slot: { playableId, slot: '720p' } };
  const state = () => db.version.findUniqueOrThrow({ where: v720, select: { id: true, state: true } });
  expect(['queued', 'processing']).toContain((await state()).state); // em andamento quando a troca chega

  const novo = readFileSync(makeClip(dir, 'nova.mkv', 1920, 1080, 3));
  const create = await fetch(`${base}/uploads`, {
    method: 'POST',
    headers: {
      'Tus-Resumable': '1.0.0', 'Upload-Length': String(novo.length), ...headers,
      'Upload-Metadata': `filename ${b64('nova.mkv')},playableId ${b64(String(playableId))},replaceOriginal ${b64('true')}`,
    },
  });
  expect(create.status).toBe(201);
  const patch = await fetch(new URL(create.headers.get('location')!, base), {
    method: 'PATCH',
    headers: { 'Tus-Resumable': '1.0.0', 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0', ...headers },
    body: novo,
  });
  expect(patch.status).toBe(204);
  await drain(db, media.queue);

  const nova = await db.source.findFirstOrThrow({ where: { playableId, role: 'original' } });
  // a duração mostra que é a fonte nova
  expect(nova.duration).toBeLessThan(10);
  expect(await db.version.findUnique({ where: v720, select: { state: true, origin: true, sourceId: true } }))
    .toEqual({ state: 'ready', origin: 'generated', sourceId: nova.id });
  expect(await db.job.count({ where: { kind: 'video', targetId: (await state()).id, state: 'done' } })).toBe(1);
}, 120_000);

it('troca leva a legenda enviada (mesmos language, label, isDefault, forced, enabled, vttPath) para a nova fonte e o arquivo segue no disco', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fc-troca-leg-'));
  const dataDir = path.join(dir, 'data');
  const { db, config } = await mediaDb(dataDir);
  const server = await createServer({ config, db, encoder: 'cpu', scanIntervalMs: 0 });
  open.push({ server, db, dir });
  const { app, media } = server;
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const headers = { [ACTOR_HEADER]: encodeActor('Ana') };

  const { playableId, sourceId } = await seed(db, makeClip(dir, 'velha.mkv', 640, 360, 2));
  const rel = `originals/${playableId}/${sourceId}.mkv`;
  mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
  copyFileSync(path.join(dir, 'velha.mkv'), path.join(dataDir, rel));
  await db.source.update({ where: { id: sourceId }, data: { path: rel } });
  await media.sourceAdded(sourceId);
  await drain(db, media.queue);

  const vttPath = `${playableId}/legendas/abc.vtt`;
  mkdirSync(path.join(dataDir, 'media', String(playableId), 'legendas'), { recursive: true });
  for (const e of ['vtt', 'm3u8']) writeFileSync(path.join(dataDir, 'media', String(playableId), 'legendas', `abc.${e}`), 'x');
  const t = new Date('2026-01-01T00:00:00Z');
  await db.subtitleTrack.create({
    data: { sourceId, streamIndex: null, language: 'pt', label: 'Minha', isDefault: 1, forced: 1, enabled: 0, vttPath, state: 'ready', createdAt: t, updatedAt: t },
  });

  const novo = readFileSync(makeClip(dir, 'nova.mkv', 640, 360, 2));
  const create = await fetch(`${base}/uploads`, {
    method: 'POST',
    headers: {
      'Tus-Resumable': '1.0.0', 'Upload-Length': String(novo.length), ...headers,
      'Upload-Metadata': `filename ${b64('nova.mkv')},playableId ${b64(String(playableId))},replaceOriginal ${b64('true')}`,
    },
  });
  expect(create.status).toBe(201);
  const patch = await fetch(new URL(create.headers.get('location')!, base), {
    method: 'PATCH',
    headers: { 'Tus-Resumable': '1.0.0', 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0', ...headers },
    body: novo,
  });
  expect(patch.status).toBe(204);
  await drain(db, media.queue);

  const nova = await db.source.findFirstOrThrow({ where: { playableId, role: 'original' } });
  expect(nova.id).not.toBe(sourceId);
  const subs = await db.subtitleTrack.findMany({ where: { streamIndex: null } });
  expect(subs).toHaveLength(1);
  expect(subs[0]).toMatchObject({ sourceId: nova.id, language: 'pt', label: 'Minha', isDefault: 1, forced: 1, enabled: 0, vttPath, createdAt: t });
  for (const e of ['vtt', 'm3u8']) expect(existsSync(path.join(dataDir, 'media', String(playableId), 'legendas', `abc.${e}`))).toBe(true);
}, 120_000);
