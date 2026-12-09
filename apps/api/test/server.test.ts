import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { insertIncoming, suggestFromFilename } from '../src/catalog/incoming-store.js';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { createServer, type Server } from '../src/server.js';
import { adminSession } from './auth.helpers.js';
import { seedMovie } from './catalog/helpers.js';
import { testDb } from './db.helpers.js';

const open: { server: Server; dataDir: string; db: Db }[] = [];
afterEach(async () => {
  for (const { server, dataDir, db } of open.splice(0)) {
    await server.app.close();
    await db.$disconnect();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// apelido: o que quem só assiste manda (salas)
const headers = { [ACTOR_HEADER]: encodeActor('Ana') };

async function start(encoder: 'cpu' | 'nvenc' = 'cpu') {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fc-server-'));
  const db = await testDb();
  const server = await createServer({
    config: loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent' }), db, encoder, scanIntervalMs: 0,
  });
  open.push({ server, dataDir, db });
  return { ...server, db, dataDir };
}

describe('createServer: as partes ligadas', () => {
  it('health informa o codificador de hardware, e null na CPU', async () => {
    const gpu = await start('nvenc');
    expect((await gpu.app.inject({ url: '/api/v1/health' })).json()).toMatchObject({ hwEncoder: 'nvenc' });
    const cpu = await start('cpu');
    expect((await cpu.app.inject({ url: '/api/v1/health' })).json()).toMatchObject({ hwEncoder: null });
  });

  it('classificar um arquivo da entrada enfileira a análise da fonte nova', async () => {
    const { app, db, dataDir } = await start();
    const rel = 'importar/Duna.2021.mkv';
    mkdirSync(path.join(dataDir, 'importar'), { recursive: true });
    writeFileSync(path.join(dataDir, rel), 'video');
    const id = await insertIncoming(db, { path: rel, originalName: 'Duna.2021.mkv', size: 5, ...suggestFromFilename('Duna.2021.mkv') });
    const res = await app.inject({
      method: 'POST', url: `/api/v1/incoming/${id}/classify`, headers: (await adminSession(app, db)).headers,
      payload: { newTitle: { kind: 'movie', name: 'Duna', year: 2021 } },
    });
    expect(res.statusCode).toBe(200);
    const src = await db.source.findFirstOrThrow({ select: { id: true } });
    const job = await db.job.findFirst({ where: { kind: 'probe' }, select: { kind: true, targetType: true, targetId: true } });
    expect(job).toEqual({ kind: 'probe', targetType: 'source', targetId: src.id });
  });

  it('apagar o título fecha a sala que usa o vídeo dele', async () => {
    const { app, db } = await start();
    const { titleId, playableId } = await seedMovie(db, { name: 'Duna', state: 'ready' });
    const room = await app.inject({ method: 'POST', url: '/api/v1/rooms', headers, payload: { playableId, name: 'Sessão' } });
    expect(room.statusCode).toBe(200);
    const roomId = room.json().id as string;
    const del = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: (await adminSession(app, db)).headers });
    expect(del.statusCode).toBe(200);
    expect((await app.inject({ url: `/api/v1/rooms/${roomId}` })).statusCode).toBe(404);
  });
});
