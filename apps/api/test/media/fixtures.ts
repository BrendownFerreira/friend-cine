import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { fold } from '../../src/catalog/titles.js';
import { loadConfig, type Config } from '../../src/config.js';
import type { Db } from '../../src/db/index.js';
import { mediaPlugin } from '../../src/media/plugin.js';
import { createMedia, type MediaService } from '../../src/media/service.js';
import { accountSession } from '../auth.helpers.js';
import { novoBancoTeste } from '../db.helpers.js';
import { CHAVE, KEY_ID, mediaConfigFor, SEGREDO_CONTROLE, startFakeGo } from '../mediaserver.go-de-mentira.js';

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
export async function seed(db: Db, file: string): Promise<{ playableId: number; sourceId: number }> {
  const t = new Date();
  const name = 'Filme Teste';
  const title = await db.title.create({ data: { kind: 'movie', name, nameFold: fold(name), createdAt: t, updatedAt: t } });
  const { id: playableId } = await db.playable.create({ data: { titleId: title.id, createdAt: t, updatedAt: t } });
  const { id: sourceId } = await db.source.create({
    data: { playableId, role: 'original', path: file, size: 1n, createdAt: t, updatedAt: t },
  });
  for (const slot of ['original', '2160p', '1080p', '720p', '360p'])
    await db.version.create({ data: { playableId, slot, state: slot === 'original' ? 'queued' : 'off', createdAt: t, updatedAt: t } });
  return { playableId, sourceId };
}

/** Espera a fila esvaziar (jobs encadeados entram depois do anterior terminar). */
export async function drain(db: Db, queue: { idle(): Promise<void> }, timeoutMs = 120_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    await queue.idle();
    if (!(await db.job.count({ where: { state: { in: ['queued', 'running'] } } }))) return;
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

/** Banco de teste novo e a config da API (codificador CPU) apontando para ele, com DATA_DIR à parte. */
export async function mediaDb(dataDir: string): Promise<{ db: Db; config: Config }> {
  const { db, config: dbConfig } = await novoBancoTeste();
  const { DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE } = dbConfig;
  const config = loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent', HW_ENCODER: 'cpu' });
  return { db, config: { ...config, DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE } };
}

/**
 * App com o plugin de mídia (codificador CPU) num banco de teste novo; fechar o app fecha o banco. `actor`: cookie de admin ("Bruno").
 * `go`: o Go de mentira servindo a pasta de mídia (o master responde; sem ele, todo vídeo dá 503).
 */
export async function openMedia(dataDir: string, o: { go?: boolean } = {}): Promise<{ db: Db; media: MediaService; app: FastifyInstance; actor: Record<string, string> }> {
  const { db, config } = await mediaDb(dataDir);
  const media = createMedia({ db, config, encoder: 'cpu' });
  const go = o.go ? await startFakeGo({ keyId: KEY_ID, key: CHAVE, dir: path.join(dataDir, 'media'), controlSecret: SEGREDO_CONTROLE }) : null;
  const app = await buildApp({ config, db, media: go ? mediaConfigFor(go) : null });
  app.addHook('onClose', async () => {
    await db.$disconnect();
    await go?.stop();
  });
  await app.register(mediaPlugin, { media });
  await app.ready();
  const { headers: actor } = await accountSession(app, db, { username: 'bruno', displayName: 'Bruno' });
  return { db, media, app, actor };
}

/** Banco de teste, mídia (codificador CPU) e app com o plugin; `close()` apaga a pasta temporária. `go`: como em `openMedia`. */
export async function setupMedia(o: { go?: boolean } = {}): Promise<{ dir: string; db: Db; media: MediaService; app: FastifyInstance; actor: Record<string, string>; close(): Promise<void> }> {
  const dir = tempDir();
  const { db, media, app, actor } = await openMedia(path.join(dir, 'data'), o);
  const close = async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  return { dir, db, media, app, actor, close };
}

/** Endereço do master com um token desta API, como o detalhe do vídeo entrega (sem `sourceId`: a fonte original). */
export const masterOf = (app: FastifyInstance, playableId: number, sourceId?: number): string =>
  app.mediaGate.links.forSession(1).master({ id: sourceId ?? 0, playableId, role: sourceId === undefined ? 'original' : 'custom' });
