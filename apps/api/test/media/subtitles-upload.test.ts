import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ACTOR_HEADER, encodeActor, SUBTITLE_MAX_BYTES } from '@friend-cine/shared';
import { afterEach, expect, it } from 'vitest';
import { parseProbe } from '../../src/media/probe.js';
import { drain, makeH264, seed, setupMedia, tempDir } from './fixtures.js';

const actor = { [ACTOR_HEADER]: encodeActor('Bruno') };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

const SRT = '1\n00:00:01,000 --> 00:00:03,000\nOlá\n\n2\n00:00:05,000 --> 00:00:07,500\nMundo\n';
const post = (t: Awaited<ReturnType<typeof setupMedia>>, sourceId: number, payload: object) =>
  t.app.inject({ method: 'POST', url: `/api/v1/sources/${sourceId}/subtitles`, headers: actor, payload });

async function ready() {
  const t = await setupMedia();
  cleanup.push(t.close);
  const ids = await seed(t.db, 'originals/1/1.mkv');
  await t.db.source.update({ where: { id: ids.sourceId }, data: { width: 854, height: 480, duration: 14 } });
  return { t, ...ids };
}
const file = (t: Awaited<ReturnType<typeof setupMedia>>, rel: string) => path.join(t.media.mediaRoot, ...rel.split('/'));

it('envio .srt: linha sem streamIndex, WebVTT e playlist no disco, atividade gravada', async () => {
  const { t, playableId, sourceId } = await ready();
  const res = await post(t, sourceId, { filename: 'Legenda.SRT', language: 'pt-BR', label: 'Português', content: SRT });
  expect(res.statusCode).toBe(200);
  const s = res.json();
  expect(s).toMatchObject({ sourceId, streamIndex: null, language: 'pt-BR', label: 'Português', format: 'webvtt', state: 'ready', supported: true });
  expect(s.vttUrl).toMatch(new RegExp(`^/media/${playableId}/legendas/[0-9a-f-]+\\.vtt$`));
  const vtt = file(t, s.vttUrl.slice('/media/'.length));
  expect(existsSync(vtt)).toBe(true);
  expect(existsSync(vtt.replace(/\.vtt$/, '.m3u8'))).toBe(true);
  const act = await t.db.activity.findFirst({ where: { entity: 'subtitle_track', action: 'upload' } });
  expect(act?.summary).toBe('Enviou a legenda Português (Legenda.SRT)');
});

it('rótulo vazio: o resumo usa o idioma', async () => {
  const { t, sourceId } = await ready();
  const s = (await post(t, sourceId, { filename: 'a.srt', language: 'por', label: '', content: SRT })).json();
  expect(s.label).toBeNull();
  const act = await t.db.activity.findFirst({ where: { entity: 'subtitle_track', action: 'upload' } });
  expect(act?.summary).toBe('Enviou a legenda por (a.srt)');
});

it('apagar uma linha que sumiu (outro id com o mesmo vttPath): 404 e os arquivos da viva ficam', async () => {
  const { t, sourceId } = await ready();
  const old = (await post(t, sourceId, { filename: 'a.srt', language: 'por', label: null, content: SRT })).json();
  const vtt = file(t, old.vttUrl.slice('/media/'.length));
  const row = await t.db.subtitleTrack.findUniqueOrThrow({ where: { id: old.id } });
  await t.db.subtitleTrack.delete({ where: { id: old.id } });
  const at = new Date();
  await t.db.subtitleTrack.create({ data: { sourceId, streamIndex: null, language: 'por', format: 'webvtt', supported: 1, state: 'ready', vttPath: row.vttPath, createdAt: at, updatedAt: at } });
  expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/subtitle-tracks/${old.id}`, headers: actor })).statusCode).toBe(404);
  expect(existsSync(vtt)).toBe(true);
  expect(await t.db.activity.count({ where: { action: 'delete' } })).toBe(0);
});

it.each([
  ['extensão .ass', { filename: 'a.ass', language: 'por', label: null, content: SRT }],
  ['idioma inválido', { filename: 'a.srt', language: 'xx_YY', label: null, content: SRT }],
  ['mais de 2 MB em bytes', { filename: 'a.srt', language: 'por', label: null, content: 'é'.repeat(SUBTITLE_MAX_BYTES / 2 + 1) }],
])('recusa com 400: %s', async (_n, payload) => {
  const { t, sourceId } = await ready();
  expect((await post(t, sourceId, payload)).statusCode).toBe(400);
});

it('corpo acima do bodyLimit: 413; fonte inexistente: 404', async () => {
  const { t, sourceId } = await ready();
  expect((await post(t, sourceId, { filename: 'a.srt', language: 'por', label: null, content: 'x'.repeat(3 * 1024 * 1024) })).statusCode).toBe(413);
  expect((await post(t, 99999, { filename: 'a.srt', language: 'por', label: null, content: SRT })).statusCode).toBe(404);
});

it('master lista a enviada depois das extraídas', async () => {
  const { t, playableId, sourceId } = await ready();
  const at = new Date();
  await t.db.version.updateMany({ where: { playableId, slot: 'original' }, data: { state: 'ready', sourceId, hlsDir: `${playableId}/${sourceId}/video/original`, width: 854, height: 480, codec: 'avc1.64001f', bitrate: 1000, peakBitrate: 1000 } });
  await t.db.subtitleTrack.create({ data: { sourceId, streamIndex: 2, language: 'eng', format: 'subrip', supported: 1, state: 'ready', vttPath: `${playableId}/${sourceId}/subs/9.vtt`, createdAt: at, updatedAt: at } });
  const up = (await post(t, sourceId, { filename: 'a.vtt', language: 'por', label: null, content: `WEBVTT\n\n${SRT.split('\n\n')[0]!.replace(',', '.').replace(',', '.').split('\n').slice(1).join('\n')}\n` })).json();
  expect(up.streamIndex).toBeNull();
  const m = (await t.app.inject(`/api/v1/playables/${playableId}/master.m3u8`)).body;
  const langs = [...m.matchAll(/TYPE=SUBTITLES.*LANGUAGE="([^"]+)"/g)].map((x) => x[1]);
  expect(langs).toEqual(['eng', 'por']);
  const d = (await t.app.inject(`/api/v1/playables/${playableId}`)).json();
  expect(d.subtitleTracks.map((x: { streamIndex: number | null }) => x.streamIndex)).toEqual([2, null]);
});

it('apagar enviada: linha e arquivos somem; extraída dá 409', async () => {
  const { t, sourceId } = await ready();
  const s = (await post(t, sourceId, { filename: 'a.srt', language: 'por', label: null, content: SRT })).json();
  const vtt = file(t, s.vttUrl.slice('/media/'.length));
  const del = await t.app.inject({ method: 'DELETE', url: `/api/v1/subtitle-tracks/${s.id}`, headers: actor });
  expect(del.statusCode).toBe(200);
  expect(del.json()).toEqual({ ok: true });
  expect(await t.db.subtitleTrack.count({ where: { id: s.id } })).toBe(0);
  expect(existsSync(vtt)).toBe(false);
  expect(existsSync(vtt.replace(/\.vtt$/, '.m3u8'))).toBe(false);
  expect(await t.db.activity.count({ where: { entity: 'subtitle_track', action: 'delete' } })).toBe(1);

  const at = new Date();
  const emb = await t.db.subtitleTrack.create({ data: { sourceId, streamIndex: 2, language: 'eng', format: 'subrip', supported: 1, createdAt: at, updatedAt: at } });
  expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/subtitle-tracks/${emb.id}`, headers: actor })).statusCode).toBe(409);
  expect((await t.app.inject({ method: 'DELETE', url: '/api/v1/subtitle-tracks/99999', headers: actor })).statusCode).toBe(404);
});

it('probe de novo mantém a enviada', async () => {
  const dir = tempDir();
  cleanup.push(async () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const t = await setupMedia();
  cleanup.push(t.close);
  const { sourceId } = await seed(t.db, makeH264(dir, 4));
  await t.media.sourceAdded(sourceId);
  await drain(t.db, t.media.queue);
  const s = (await post(t, sourceId, { filename: 'a.srt', language: 'por', label: null, content: SRT })).json();
  await t.media.sourceAdded(sourceId);
  await drain(t.db, t.media.queue);
  const rows = await t.db.subtitleTrack.findMany({ where: { sourceId } });
  expect(rows.some((r) => r.id === s.id && r.streamIndex === null && r.state === 'ready')).toBe(true);
  expect(rows.filter((r) => r.streamIndex !== null)).toHaveLength(1);
  expect(existsSync(path.join(t.media.mediaRoot, ...s.vttUrl.slice('/media/'.length).split('/')))).toBe(true);
}, 120_000);

it('probe: legenda com disposition.default nasce isDefault false', () => {
  const p = parseProbe({
    format: { format_name: 'matroska,webm', duration: '10' },
    streams: [{ index: 0, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'por' }, disposition: { default: 1 } }],
  });
  expect(p.subtitles[0]!.isDefault).toBe(false);
});

it('PATCH de idioma: grava canônico nas duas tabelas e recusa formato inválido', async () => {
  const { t, sourceId } = await ready();
  const at = new Date();
  const a = await t.db.audioTrack.create({ data: { sourceId, streamIndex: 1, language: 'und', codec: 'aac', channels: 2, createdAt: at, updatedAt: at } });
  const s = (await post(t, sourceId, { filename: 'a.srt', language: 'por', label: null, content: SRT })).json();
  const patch = (url: string, payload: object) => t.app.inject({ method: 'PATCH', url, headers: actor, payload });
  const ra = await patch(`/api/v1/audio-tracks/${a.id}`, { language: 'pt-br' });
  expect(ra.statusCode).toBe(200);
  expect(ra.json().language).toBe('pt-BR');
  const rs = await patch(`/api/v1/subtitle-tracks/${s.id}`, { language: 'es-419' });
  expect(rs.json().language).toBe('es-419');
  const keep = await patch(`/api/v1/audio-tracks/${a.id}`, { enabled: true, isDefault: true, label: 'Meu rótulo' });
  expect(keep.statusCode).toBe(200);
  const lang = (await patch(`/api/v1/audio-tracks/${a.id}`, { language: 'en' })).json();
  expect(lang).toMatchObject({ language: 'en', label: 'Meu rótulo', enabled: true, isDefault: true });
  expect((await patch(`/api/v1/audio-tracks/${a.id}`, { language: 'xx_YY' })).statusCode).toBe(400);
  expect((await t.db.audioTrack.findUniqueOrThrow({ where: { id: a.id } })).language).toBe('en');
});
