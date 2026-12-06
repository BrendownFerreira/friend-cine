import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { openDb, type Db } from '../../src/db/index.js';
import { mediaPlugin } from '../../src/media/plugin.js';
import { createMedia, type MediaService } from '../../src/media/service.js';

export const tempDir = () => mkdtempSync(path.join(tmpdir(), 'friend-cine-midia-'));

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

/**
 * MKV pequeno: H.264 8-bit 854×480 (cópia), AAC estéreo (cópia), AC-3 estéreo marcado como padrão (vira AAC),
 * legenda SRT forçada e uma PGS-like ausente (gerar PGS não é possível com FFmpeg puro).
 */
export function makeH264(dir: string, seconds = 14): string {
  const srt = path.join(dir, 'leg.srt');
  writeFileSync(srt, '1\n00:00:01,000 --> 00:00:03,000\nOlá\n\n2\n00:00:05,000 --> 00:00:07,000\nMundo\n');
  const out = path.join(dir, 'h264.mkv');
  ff(['-f', 'lavfi', '-i', `testsrc2=s=854x480:r=24:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=f=440:d=${seconds}`, '-f', 'lavfi', '-i', `sine=f=660:d=${seconds}`, '-i', srt,
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s',
    // GOP irregular (quadro-chave a cada 3 s) para provar que as geradas seguem os quadros-chave da fonte
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '72', '-keyint_min', '72', '-sc_threshold', '0', '-pix_fmt', 'yuv420p',
    '-c:a:0', 'aac', '-ac:a:0', '2', '-c:a:1', 'ac3', '-ac:a:1', '2', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Inglês',
    '-metadata:s:a:1', 'language=pt-BR', '-metadata:s:a:1', 'title=Português "dublado"\nnova linha',
    '-disposition:a:0', '0', '-disposition:a:1', 'default',
    '-metadata:s:s:0', 'language=por', '-disposition:s:0', 'forced', out]);
  return out;
}

/** HEVC 10-bit: a versão original precisa ser gerada (H.264 8-bit). */
export function makeHevc10(dir: string, seconds = 4): string {
  const out = path.join(dir, 'hevc10.mkv');
  ff(['-f', 'lavfi', '-i', `testsrc2=s=640x360:r=24:d=${seconds}`, '-f', 'lavfi', '-i', `sine=d=${seconds}`,
    '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=error',
    '-c:a', 'aac', out]);
  return out;
}

/** Título, playable, a fonte original e as 5 versões, como o catálogo cria. */
export function seed(db: Db, file: string): { playableId: number; sourceId: number } {
  const t = new Date().toISOString();
  const title = db.prepare("INSERT INTO titles (kind, name, created_at, updated_at) VALUES ('movie', 'Filme Teste', ?, ?)").run(t, t);
  const pl = db.prepare('INSERT INTO playables (title_id, created_at, updated_at) VALUES (?, ?, ?)').run(title.lastInsertRowid, t, t);
  const playableId = Number(pl.lastInsertRowid);
  const src = db.prepare("INSERT INTO sources (playable_id, role, path, size, created_at, updated_at) VALUES (?, 'original', ?, 1, ?, ?)")
    .run(playableId, file, t, t);
  for (const slot of ['original', '2160p', '1080p', '720p', '360p'])
    db.prepare('INSERT INTO versions (playable_id, slot, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(playableId, slot, slot === 'original' ? 'queued' : 'off', t, t);
  return { playableId, sourceId: Number(src.lastInsertRowid) };
}

/** Espera a fila esvaziar (jobs encadeados entram depois do anterior terminar). */
export async function drain(db: Db, queue: { idle(): Promise<void> }, timeoutMs = 120_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    await queue.idle();
    const { n } = db.prepare("SELECT count(*) n FROM jobs WHERE state IN ('queued','running')").get() as { n: number };
    if (!n) return;
    if (Date.now() > until) throw new Error('fila não esvaziou');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** H.264 8-bit com tamanho e duração à escolha (preset ultrafast), sem legenda. */
export function makeClip(dir: string, name: string, width: number, height: number, seconds: number): string {
  const out = path.join(dir, name);
  ff(['-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:r=24:d=${seconds}`, '-f', 'lavfi', '-i', `sine=d=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out]);
  return out;
}

/** Banco em memória, mídia (codificador CPU) e app com o plugin; `close()` apaga a pasta temporária. */
export async function setupMedia(): Promise<{ dir: string; db: Db; media: MediaService; app: FastifyInstance; close(): Promise<void> }> {
  const dir = tempDir();
  const db: Db = openDb(':memory:');
  const config = loadConfig({ DATA_DIR: path.join(dir, 'data'), LOG_LEVEL: 'silent', HW_ENCODER: 'cpu' });
  const media = createMedia({ db, config, encoder: 'cpu' });
  const app = await buildApp({ config, db });
  await app.register(mediaPlugin, { media });
  await app.ready();
  const close = async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  return { dir, db, media, app, close };
}
