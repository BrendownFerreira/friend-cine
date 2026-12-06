import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { createServer, type Server } from '../src/server.js';
import { drain, makeClip, seed } from './media/fixtures.js';

const open: { server: Server; dir: string }[] = [];
afterEach(async () => {
  for (const { server, dir } of open.splice(0)) {
    await server.app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

const b64 = (s: string) => Buffer.from(s).toString('base64');

it('trocar a original com a 720p gerando: depois do probe da nova, a 720p é gerada de novo', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fc-troca-'));
  const dataDir = path.join(dir, 'data');
  const db = openDb(':memory:');
  const server = await createServer({
    config: loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent', HW_ENCODER: 'cpu' }), db, encoder: 'cpu', scanIntervalMs: 0,
  });
  open.push({ server, dir });
  const { app, media } = server;
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const headers = { [ACTOR_HEADER]: encodeActor('Ana') };

  // original longa (a 720p demora a gerar) guardada onde o catálogo guarda
  const { playableId, sourceId } = seed(db, makeClip(dir, 'velha.mkv', 1920, 1080, 40));
  const rel = `originals/${playableId}/${sourceId}.mkv`;
  mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
  copyFileSync(path.join(dir, 'velha.mkv'), path.join(dataDir, rel));
  db.prepare('UPDATE sources SET path = ? WHERE id = ?').run(rel, sourceId);
  media.sourceAdded(sourceId);
  await drain(db, media.queue);

  const act = await app.inject({ method: 'POST', url: `/api/v1/playables/${playableId}/versions/720p/activate`, headers });
  expect(act.statusCode).toBe(200);
  const state = () => db.prepare("SELECT id, state FROM versions WHERE playable_id = ? AND slot = '720p'").get(playableId) as { id: number; state: string };
  expect(['queued', 'processing']).toContain(state().state); // em andamento quando a troca chega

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

  const newId = (db.prepare("SELECT id FROM sources WHERE playable_id = ? AND role = 'original'").get(playableId) as { id: number }).id;
  // o SQLite reaproveita o id; a duração mostra que é a fonte nova
  expect((db.prepare('SELECT duration FROM sources WHERE id = ?').get(newId) as { duration: number }).duration).toBeLessThan(10);
  expect(db.prepare("SELECT state, origin, source_id FROM versions WHERE playable_id = ? AND slot = '720p'").get(playableId))
    .toEqual({ state: 'ready', origin: 'generated', source_id: newId });
  expect(db.prepare("SELECT count(*) n FROM jobs WHERE kind = 'video' AND target_id = ? AND state = 'done'").get(state().id)).toMatchObject({ n: 1 });
}, 120_000);
