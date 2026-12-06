import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { openDb } from '../../src/db/index.js';
import { mediaPlugin } from '../../src/media/plugin.js';
import { createMedia } from '../../src/media/service.js';
import { drain, makeHevc10, seed, tempDir } from './fixtures.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

async function setup() {
  const dir = tempDir();
  const db = openDb(':memory:');
  const config = loadConfig({ DATA_DIR: path.join(dir, 'data'), LOG_LEVEL: 'silent', HW_ENCODER: 'cpu' });
  const media = createMedia({ db, config, encoder: 'cpu' });
  const app = await buildApp({ config, db });
  await app.register(mediaPlugin, { media });
  await app.ready();
  cleanup.push(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { dir, db, media };
}

/** O que o catálogo deixa depois de trocar a original: as posições reativadas voltam `queued`, ligadas à fonte nova. */
const queueLikeReplace = (db: ReturnType<typeof openDb>, playableId: number, sourceId: number, slots: string[]) => {
  for (const slot of slots)
    db.prepare("UPDATE versions SET state = 'queued', source_id = ?, origin = NULL WHERE playable_id = ? AND slot = ?")
      .run(sourceId, playableId, slot);
};
const stateOf = (db: ReturnType<typeof openDb>, playableId: number, slot: string) =>
  db.prepare('SELECT state, origin, source_id FROM versions WHERE playable_id = ? AND slot = ?').get(playableId, slot);

describe('reativar posições depois da troca da original', () => {
  it('posição que a fonte nova não comporta termina off, nunca presa em queued', async () => {
    const { dir, db, media } = await setup();
    const ids = seed(db, makeHevc10(dir, 2)); // 640x360: não comporta 2160p
    queueLikeReplace(db, ids.playableId, ids.sourceId, ['2160p']);
    media.sourceAdded(ids.sourceId, { reactivate: ['2160p'] });
    await drain(db, media.queue);
    expect(stateOf(db, ids.playableId, '2160p')).toEqual({ state: 'off', origin: null, source_id: null });
    expect(db.prepare("SELECT count(*) n FROM jobs WHERE kind = 'video'").get()).toEqual({ n: 1 }); // só a original
  }, 60_000);

  it('probe da fonte nova que falha desliga as posições reativadas', async () => {
    const { dir, db, media } = await setup();
    const bad = path.join(dir, 'ruim.mkv');
    writeFileSync(bad, 'isto não é um vídeo');
    const ids = seed(db, bad);
    queueLikeReplace(db, ids.playableId, ids.sourceId, ['720p', '1080p']);
    media.sourceAdded(ids.sourceId, { reactivate: ['720p', '1080p'] });
    await drain(db, media.queue);
    expect(db.prepare("SELECT state FROM jobs WHERE kind = 'probe'").get()).toEqual({ state: 'failed' });
    expect(stateOf(db, ids.playableId, '720p')).toEqual({ state: 'off', origin: null, source_id: null });
    expect(stateOf(db, ids.playableId, '1080p')).toEqual({ state: 'off', origin: null, source_id: null });
    expect(stateOf(db, ids.playableId, 'original')).toMatchObject({ state: 'failed' });
  }, 60_000);
});
