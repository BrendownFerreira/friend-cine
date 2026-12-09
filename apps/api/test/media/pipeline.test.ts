import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { routes } from '@friend-cine/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaService } from '../../src/media/service.js';
import { drain, makeH264, makeHevc10, openMedia, seed, tempDir } from './fixtures.js';

const segDurations = (file: string) =>
  readFileSync(file, 'utf8').split('\n').filter((l) => l.startsWith('#EXTINF:')).map((l) => Number.parseFloat(l.slice(8)));

const setup = openMedia;

describe('pipeline de mídia (ponta a ponta, FFmpeg real, libx264)', () => {
  let dir: string;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let ids: { playableId: number; sourceId: number };
  let media: MediaService;

  beforeAll(async () => {
    dir = tempDir();
    const file = makeH264(dir);
    ctx = await setup(path.join(dir, 'data'));
    media = ctx.media;
    ids = await seed(ctx.db, file);
    await media.sourceAdded(ids.sourceId);
    await drain(ctx.db, media.queue);
  }, 120_000);

  afterAll(async () => {
    await ctx?.app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it('probe grava a fonte e as faixas; H.264 vira cópia (passthrough) e tudo fica pronto', async () => {
    const res = await ctx.app.inject({ url: `/api/v1/playables/${ids.playableId}`, headers: ctx.actor });
    expect(res.statusCode).toBe(200); // a resposta passou no schema do shared
    const d = routes.getPlayable.response.parse(res.json());
    expect(d.sources[0]).toMatchObject({ videoCodec: 'h264', width: 854, height: 480, hdr: false, pixFmt: 'yuv420p' });
    expect(d.sources[0]!.masterUrl).toBe(`/api/v1/playables/${ids.playableId}/master.m3u8`);
    expect(d.sources[0]!.thumbsUrl).toMatch(/^\/media\/.*\/thumbs-\d+\/thumbs\.vtt$/);
    expect(d.sources[0]!.previewUrl).toMatch(/^\/media\/.*\/preview-\d+\.mp4$/);
    expect(d.title.posterUrl).toMatch(/^\/media\/.*\/poster-\d+\.jpg$/); // sem TMDB cai no pôster de reserva
    expect(d.versions.find((v) => v.slot === 'original')).toMatchObject({ state: 'ready', origin: 'passthrough', width: 854, height: 480 });
    expect(d.versions.find((v) => v.slot === 'original')!.codec).toMatch(/^avc1\.64/);
    expect(d.audioTracks.map((a) => [a.language, a.isOriginal, a.state, a.label])).toEqual([
      ['eng', false, 'ready', 'Inglês'],
      ['pt-BR', true, 'ready', 'Português "dublado" nova linha'],
    ]);
    expect(d.subtitleTracks).toMatchObject([{ language: 'por', forced: true, supported: true, state: 'ready' }]);
    expect(d.subtitleTracks[0]!.vttUrl).toMatch(/^\/media\/.*\.vtt$/);
    expect(d.activeJobs).toEqual([]);
    // nenhum caminho de disco sai pela API (nem com as barras escapadas do JSON)
    for (const p of [dir, JSON.stringify(dir).slice(1, -1), 'h264.mkv']) expect(res.body).not.toContain(p);
  });

  it('master dinâmico com a versão pronta, áudios e legenda; sem cache e com CORS', async () => {
    const res = await ctx.app.inject(`/api/v1/playables/${ids.playableId}/master.m3u8`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('mpegurl');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    const m = res.body;
    expect(m.match(/TYPE=AUDIO/g)).toHaveLength(2);
    expect(m).toContain('NAME="Português dublado nova linha",LANGUAGE="pt-BR",DEFAULT=YES'); // o original é o padrão
    expect(m.match(/TYPE=SUBTITLES/g)).toHaveLength(1);
    expect(m.match(/#EXT-X-STREAM-INF/g)).toHaveLength(1);
    expect(m).toContain('RESOLUTION=854x480');
    // cada URI do master existe no estático
    for (const uri of m.match(/\/media\/[^"\n]+/g)!) expect((await ctx.app.inject(uri)).statusCode, uri).toBe(200);
    const vtt = await ctx.app.inject(m.match(/\/media\/[^"]+subs\/\d+\.m3u8/)![0].replace('.m3u8', '.vtt'));
    expect(vtt.body).toContain('WEBVTT');
    expect(vtt.body).toContain('Olá');
    expect(vtt.headers['cache-control']).toBe('no-cache');
  });

  it('faixa desligada some do master sem regerar nada; padrão é único por fonte; atividade gravada', async () => {
    const d = routes.getPlayable.response.parse((await ctx.app.inject({ url: `/api/v1/playables/${ids.playableId}`, headers: ctx.actor })).json());
    const [eng, por] = d.audioTracks;
    const off = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/audio-tracks/${por!.id}`, headers: ctx.actor, payload: { enabled: false } });
    expect(off.json()).toMatchObject({ enabled: false });
    let m = (await ctx.app.inject(`/api/v1/playables/${ids.playableId}/master.m3u8`)).body;
    expect(m.match(/TYPE=AUDIO/g)).toHaveLength(1);
    await ctx.app.inject({ method: 'PATCH', url: `/api/v1/audio-tracks/${por!.id}`, headers: ctx.actor, payload: { enabled: true } });
    await ctx.app.inject({ method: 'PATCH', url: `/api/v1/audio-tracks/${eng!.id}`, headers: ctx.actor, payload: { isDefault: true, label: 'Original\u0007' } });
    const after = routes.getPlayable.response.parse((await ctx.app.inject({ url: `/api/v1/playables/${ids.playableId}`, headers: ctx.actor })).json());
    expect(after.audioTracks.map((a) => [a.isDefault, a.label])).toEqual([[true, 'Original'], [false, 'Português "dublado" nova linha']]);
    m = (await ctx.app.inject(`/api/v1/playables/${ids.playableId}/master.m3u8`)).body;
    expect(m).toContain('NAME="Original",LANGUAGE="eng",DEFAULT=YES');
    const sub = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/subtitle-tracks/${after.subtitleTracks[0]!.id}`, headers: ctx.actor, payload: { forced: false } });
    expect(sub.json()).toMatchObject({ forced: false });
    expect((await ctx.app.inject({ method: 'PATCH', url: `/api/v1/audio-tracks/${eng!.id}`, payload: { enabled: true } })).statusCode).toBe(401);
    const acts = await ctx.db.activity.findMany({ where: { entity: { in: ['audio_track', 'subtitle_track'] } } });
    expect(acts).toHaveLength(4);
  });

  it('ativar 360p gera da original com quadros-chave alinhados; acima da fonte só arquivo próprio', async () => {
    for (const slot of ['1080p', '720p'])
      expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/playables/${ids.playableId}/versions/${slot}/activate`, headers: ctx.actor })).json())
        .toMatchObject({ error: { code: 'CONFLICT' } });
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/playables/${ids.playableId}/versions/original/activate`, headers: ctx.actor })).statusCode).toBe(400);
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/playables/${ids.playableId}/versions/360p/activate`, headers: ctx.actor });
    expect(res.json()).toMatchObject({ slot: '360p', state: 'queued', origin: 'generated', sourceId: ids.sourceId });
    const jobs = routes.listJobs.response.parse((await ctx.app.inject({ url: `/api/v1/jobs?playableId=${ids.playableId}&kind=video`, headers: ctx.actor })).json());
    expect(jobs.items[0]).toMatchObject({ kind: 'video', label: 'Filme Teste — 360p', resource: 'cpu' });
    expect(['queued', 'running']).toContain(jobs.items[0]!.state);
    await drain(ctx.db, media.queue);
    const d = routes.getPlayable.response.parse((await ctx.app.inject({ url: `/api/v1/playables/${ids.playableId}`, headers: ctx.actor })).json());
    expect(d.versions.find((v) => v.slot === '360p')).toMatchObject({ state: 'ready', width: 640, height: 360 });
    const m = (await ctx.app.inject(`/api/v1/playables/${ids.playableId}/master.m3u8`)).body;
    const inf = m.split('\n').filter((l) => l.startsWith('#EXT-X-STREAM-INF'));
    expect(inf).toHaveLength(2);
    expect(inf[0]).toContain('RESOLUTION=854x480');
    expect(inf[1]).toContain('RESOLUTION=640x360');
    // a fonte tem quadro-chave a cada 3 s: cópia e gerada cortam os segmentos nos mesmos instantes
    const root = path.join(dir, 'data', 'media', String(ids.playableId), String(ids.sourceId), 'video');
    const orig = segDurations(path.join(root, 'original', 'index.m3u8'));
    const gen = segDurations(path.join(root, '360p', 'index.m3u8'));
    expect(gen.slice(0, -1)).toEqual(orig.slice(0, -1));
    expect(gen.length).toBe(orig.length);
    expect(Math.abs(gen.at(-1)! - orig.at(-1)!)).toBeLessThan(0.1); // duração do último pacote copiado
    expect(orig[0]).toBeCloseTo(6, 1);
  }, 120_000);

  it('desativar cancela, apaga a pasta e tira do master; cancelar/tentar de novo pela API', async () => {
    const root = path.join(dir, 'data', 'media', String(ids.playableId), String(ids.sourceId), 'video', '360p');
    expect(existsSync(root)).toBe(true);
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/playables/${ids.playableId}/versions/360p/deactivate`, headers: ctx.actor });
    expect(res.json()).toMatchObject({ state: 'off', origin: null, sourceId: null });
    expect(existsSync(root)).toBe(false);
    expect((await ctx.app.inject(`/api/v1/playables/${ids.playableId}/master.m3u8`)).body.match(/#EXT-X-STREAM-INF/g)).toHaveLength(1);

    // cancela (na fila ou já rodando) e tenta de novo
    await ctx.app.inject({ method: 'POST', url: `/api/v1/playables/${ids.playableId}/versions/360p/activate`, headers: ctx.actor });
    const job = await ctx.db.job.findFirstOrThrow({ where: { kind: 'video' }, orderBy: { id: 'desc' }, select: { id: true } });
    const canceled = await ctx.app.inject({ method: 'POST', url: `/api/v1/jobs/${job.id}/cancel`, headers: ctx.actor });
    expect(canceled.json()).toMatchObject({ state: 'canceled', label: 'Filme Teste — 360p' });
    const v360 = { playableId_slot: { playableId: ids.playableId, slot: '360p' } };
    expect(await ctx.db.version.findUnique({ where: v360, select: { state: true } })).toEqual({ state: 'off' });
    const retried = await ctx.app.inject({ method: 'POST', url: `/api/v1/jobs/${job.id}/retry`, headers: ctx.actor });
    expect(retried.json()).toMatchObject({ state: 'queued' });
    const requeued = await ctx.db.version.findUniqueOrThrow({ where: v360 });
    expect(requeued.sourceId).toBe(ids.sourceId);
    expect(['queued', 'processing']).toContain(requeued.state);
    await drain(ctx.db, media.queue);
    expect(await ctx.db.version.findUnique({ where: v360, select: { state: true } })).toEqual({ state: 'ready' });
    const acts = (await ctx.db.activity.findMany({ where: { entity: { in: ['version', 'job'] } }, orderBy: { id: 'asc' } })).map((r) => r.action);
    expect(acts).toEqual(['activate', 'deactivate', 'activate', 'cancel', 'retry']);
  }, 120_000);

  it('estático de /media: Range com Accept-Ranges, cache de segmento, sem sair da pasta', async () => {
    const seg = `/media/${ids.playableId}/${ids.sourceId}/video/original/seg-00000.m4s`;
    const full = await ctx.app.inject(seg);
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.headers['cache-control']).toBe('public, max-age=86400');
    const part = await ctx.app.inject({ url: seg, headers: { range: 'bytes=0-99' } });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload.length).toBe(100);
    for (const url of ['/media/../friend-cine.db', '/media/%2e%2e/%2e%2e/h264.mkv', '/media/..%2f..%2fh264.mkv', `/media/${ids.playableId}/`])
      expect([403, 404], url).toContain((await ctx.app.inject(url)).statusCode);
    expect((await ctx.app.inject('/api/v1/playables/999/master.m3u8')).statusCode).toBe(404);
  });

});

describe('fonte recusada', () => {
  it('playlist disfarçada de .mkv não é processada (o FFmpeg leria outros arquivos do disco)', async () => {
    const dir = tempDir();
    const ctx = await setup(path.join(dir, 'data'));
    try {
      // como o catálogo guarda: dentro de DATA_DIR/originals
      mkdirSync(path.join(dir, 'data', 'originals'), { recursive: true });
      const fake = path.join(dir, 'data', 'originals', 'filme.mkv');
      writeFileSync(fake, `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXTINF:10,
${makeHevc10(dir, 2)}
#EXT-X-ENDLIST
`);
      const ids = await seed(ctx.db, fake);
      await ctx.media.sourceAdded(ids.sourceId);
      await drain(ctx.db, ctx.media.queue);
      const job = await ctx.db.job.findFirstOrThrow({ where: { kind: 'probe' } });
      expect(job.state).toBe('failed');
      expect(job.error).not.toContain(dir);
      expect(job.error).toContain('DATA_DIR');
      expect(await ctx.db.job.count({ where: { kind: { not: 'probe' } } })).toBe(0);
      expect(await ctx.db.version.findUnique({ where: { playableId_slot: { playableId: ids.playableId, slot: 'original' } }, select: { state: true } }))
        .toEqual({ state: 'failed' });
    } finally {
      await ctx.app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

describe('fonte HEVC 10-bit', () => {
  it('a versão original é gerada (H.264 8-bit) e a fonte custom tem master próprio', async () => {
    const dir = tempDir();
    const ctx = await setup(path.join(dir, 'data'));
    try {
      const ids = await seed(ctx.db, makeHevc10(dir));
      await ctx.media.sourceAdded(ids.sourceId);
      await drain(ctx.db, ctx.media.queue);
      const slotOf = (slot: string) => ({ playableId_slot: { playableId: ids.playableId, slot } });
      const v = await ctx.db.version.findUniqueOrThrow({ where: slotOf('original') });
      expect(v, String(v.error)).toMatchObject({ state: 'ready', origin: 'generated', width: 640, height: 360 });
      expect(v.codec).toMatch(/^avc1\.64/);
      const src = await ctx.db.source.findUnique({ where: { id: ids.sourceId }, select: { videoCodec: true, pixFmt: true } });
      expect(src).toEqual({ videoCodec: 'hevc', pixFmt: 'yuv420p10le' });
      // GOP fixo de 2 s na original gerada
      const segs = segDurations(path.join(dir, 'data', 'media', String(ids.playableId), String(ids.sourceId), 'video', 'original', 'index.m3u8'));
      expect(segs.length).toBeGreaterThan(0);

      // custom 360p: mesmo arquivo como "arquivo próprio" → origin custom e master na URL da fonte
      const t = new Date();
      const { id: custom } = await ctx.db.source.create({
        data: { playableId: ids.playableId, role: 'custom', slot: '360p', path: makeHevc10(dir, 3), size: 1n, createdAt: t, updatedAt: t },
      });
      await ctx.media.sourceAdded(custom);
      await drain(ctx.db, ctx.media.queue);
      expect(await ctx.db.version.findUnique({ where: slotOf('360p'), select: { state: true, origin: true, sourceId: true } }))
        .toEqual({ state: 'ready', origin: 'custom', sourceId: custom });
      const m = await ctx.app.inject(`/api/v1/playables/${ids.playableId}/sources/${custom}/master.m3u8`);
      expect(m.statusCode).toBe(200);
      expect(m.body.match(/#EXT-X-STREAM-INF/g)).toHaveLength(1);
      expect((await ctx.app.inject(`/api/v1/playables/${ids.playableId}/master.m3u8`)).body).not.toContain(`/${custom}/`);
      expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/playables/${ids.playableId}/versions/360p/deactivate`, headers: ctx.actor })).statusCode).toBe(409);
    } finally {
      await ctx.app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 120_000);
});
