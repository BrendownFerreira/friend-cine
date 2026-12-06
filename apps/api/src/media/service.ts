import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  IMAGES_PREFIX, generatableSlots, type AudioTrack, type Job, type JobKind, type JobState, type PlayableDetailSchema,
  type Slot, type SubtitleTrack, type Version, type VersionOrigin,
} from '@friend-cine/shared';
import type { z } from 'zod';
import { recordActivity } from '../activity.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import { JobQueue, PRIORITY, type JobEvent, type JobHandler, type JobRow, type QueueOptions } from '../jobs/queue.js';
import { detectEncoder, type Encoder } from './encoder.js';
import { CanceledError, ffprobeJson, runFfmpeg, type RunOptions } from './ffmpeg.js';
import { avc1, buildMaster, measureHls, mediaUrl, type MasterAudio, type MasterSubtitle, type MasterVersion } from './hls.js';
import { applyProbe, cleanLabel, isVideoContainer, parseProbe, type ParsedProbe, type VideoInfo } from './probe.js';
import {
  isCopyable, planAudio, planPoster, planPreview, planSubtitle, planThumbs, planVideo, subtitlePlaylist, thumbsVtt,
} from './plan.js';

type PlayableDetail = z.infer<typeof PlayableDetailSchema>;

interface SourceRow {
  id: number;
  playable_id: number;
  role: 'original' | 'custom';
  slot: Exclude<Slot, 'original'> | null;
  path: string;
  size: number;
  probe: string | null;
  duration: number | null;
  video_codec: string | null;
  width: number | null;
  height: number | null;
  pix_fmt: string | null;
  hdr: number;
  thumbs_vtt_path: string | null;
  preview_path: string | null;
  poster_path: string | null;
  created_at: string;
  updated_at: string;
}
interface VersionRow {
  id: number;
  playable_id: number;
  slot: Slot;
  state: Version['state'];
  origin: VersionOrigin | null;
  source_id: number | null;
  codec: string | null;
  width: number | null;
  height: number | null;
  bitrate: number | null;
  peak_bitrate: number | null;
  hls_dir: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}
interface AudioRow {
  id: number;
  source_id: number;
  stream_index: number;
  language: string;
  label: string | null;
  codec: string | null;
  channels: number | null;
  is_original: number;
  enabled: number;
  is_default: number;
  rendition_dir: string | null;
  state: AudioTrack['state'];
  created_at: string;
  updated_at: string;
}
interface SubtitleRow {
  id: number;
  source_id: number;
  stream_index: number;
  language: string;
  label: string | null;
  format: string | null;
  forced: number;
  enabled: number;
  is_default: number;
  supported: number;
  vtt_path: string | null;
  state: SubtitleTrack['state'];
  created_at: string;
  updated_at: string;
}
type JobLabelRow = JobRow & {
  title_name: string | null; season_no: number | null; episode_no: number | null;
  v_slot: Slot | null; a_lang: string | null; s_lang: string | null;
};

interface VideoPayload { slot: Slot; sourceId: number; origin: VersionOrigin }
interface ProbePayload { reactivate?: Slot[] }

export interface MediaOptions {
  db: Db;
  config: Config;
  log?: QueueOptions['log'];
  limits?: QueueOptions['limits'];
  /** para testes: pula a detecção */
  encoder?: Encoder;
}

const now = () => new Date().toISOString();
const bool = (n: number) => n === 1;

const KIND_LABEL: Record<JobKind, string> = {
  probe: 'análise', video: 'vídeo', audio: 'áudio', subtitle: 'legenda', thumbnails: 'miniaturas', preview: 'prévia',
};

/** Camada de mídia: fila, executores de FFmpeg, posições de versão, faixas e master dinâmico. */
export class MediaService {
  readonly queue: JobQueue;
  readonly mediaRoot: string;
  private readonly db: Db;
  private encoderReady: Promise<Encoder> | null = null;
  private encoderValue: Encoder | null = null;
  private emitter: (e: JobEvent) => void = () => undefined;

  constructor(private readonly opts: MediaOptions) {
    this.db = opts.db;
    this.mediaRoot = path.join(opts.config.DATA_DIR, 'media');
    if (opts.encoder) this.encoderReady = Promise.resolve((this.encoderValue = opts.encoder));
    this.queue = new JobQueue({
      db: opts.db,
      limits: opts.limits,
      log: opts.log,
      // o fim do stderr cita caminhos absolutos; jobs.error e versions.error saem pela API
      redact: (s) => s.split(opts.config.DATA_DIR).join('DATA_DIR'),
      emit: (e) => this.emitter(e),
      handlers: {
        probe: this.probeHandler(),
        video: this.videoHandler(),
        audio: this.audioHandler(),
        subtitle: this.subtitleHandler(),
        thumbnails: this.thumbnailsHandler(),
        preview: this.previewHandler(),
      },
    });
  }

  /** Codificador detectado (nulo até a detecção terminar). */
  get encoder(): Encoder | null {
    return this.encoderValue;
  }

  setEmitter(fn: (e: JobEvent) => void): void {
    this.emitter = fn;
  }

  start(): void {
    mkdirSync(this.mediaRoot, { recursive: true });
    this.encoderReady ??= detectEncoder(this.opts.config.HW_ENCODER).then((e) => (this.encoderValue = e));
    this.queue.start();
  }

  close(): Promise<void> {
    return this.queue.close();
  }

  // ───────────────────────────── entrada do catálogo ─────────────────────────────

  /** Fonte nova chegou (upload, importar/, custom ou troca da original): analisa e prepara. */
  sourceAdded(sourceId: number, opts: { reactivate?: Slot[] } = {}): Job {
    const src = this.source(sourceId);
    const payload: ProbePayload = opts.reactivate?.length ? { reactivate: opts.reactivate } : {};
    return this.toJob(this.queue.enqueue({
      kind: 'probe', resource: 'io', targetType: 'source', targetId: sourceId, playableId: src.playable_id,
      payload, priority: PRIORITY.original,
    }));
  }

  /**
   * Gancho `beforeDeleteMedia` do catálogo: só cancela os jobs e espera os processos. Não apaga nada, porque o catálogo
   * ainda pode desistir (409) e é ele quem remove a mídia derivada depois do commit.
   */
  async cancelFor({ playableIds, sourceIds }: { playableIds: number[]; sourceIds: number[] }): Promise<void> {
    for (const id of playableIds) await this.queue.cancelWhere('playable_id = ?', id);
    for (const id of sourceIds) await this.cancelSourceJobs(id);
  }

  private cancelSourceJobs(sourceId: number): Promise<void> {
    return this.queue.cancelWhere(
      `(target_type = 'source' AND target_id = ?)
       OR (target_type = 'audio_track' AND target_id IN (SELECT id FROM audio_tracks WHERE source_id = ?))
       OR (target_type = 'subtitle_track' AND target_id IN (SELECT id FROM subtitle_tracks WHERE source_id = ?))
       OR (target_type = 'version' AND target_id IN (SELECT id FROM versions WHERE source_id = ?))`,
      sourceId, sourceId, sourceId, sourceId,
    );
  }

  // ───────────────────────────── posições e faixas ─────────────────────────────

  async activateVersion(playableId: number, slot: Slot, actor: string): Promise<Version> {
    if (slot === 'original') throw new AppError('VALIDATION', 'A versão original é preparada automaticamente', 400);
    const v = this.version(playableId, slot);
    if (v.origin === 'custom') throw new AppError('CONFLICT', 'Esta posição usa um arquivo próprio', 409);
    if (v.state !== 'off' && v.state !== 'failed') return this.toVersion(v);
    const src = this.db.prepare("SELECT * FROM sources WHERE playable_id = ? AND role = 'original'").get(playableId) as SourceRow | undefined;
    if (!src?.width || !src.height) throw new AppError('CONFLICT', 'A fonte original ainda não foi analisada', 409);
    if (!generatableSlots(src.width, src.height).includes(slot as Exclude<Slot, 'original'>))
      throw new AppError('CONFLICT', 'Posição acima da resolução da fonte: envie um arquivo próprio', 409);
    const encoder = await this.encoderOrDetect();
    const payload: VideoPayload = { slot, sourceId: src.id, origin: 'generated' };
    this.db.transaction(() => {
      // reler depois do await: a original pode ter sido trocada ou apagada (o SQLite reaproveita ids, por isso confere o path)
      const original = this.db.prepare("SELECT id, path FROM sources WHERE playable_id = ? AND role = 'original'").get(playableId) as
        { id: number; path: string } | undefined;
      if (original?.id !== src.id || original.path !== src.path) throw new AppError('CONFLICT', 'A original mudou, tente de novo', 409);
      // idem para outra requisição que ativou ou enviou arquivo próprio nesse meio-tempo
      const cur = this.version(playableId, slot);
      if (cur.origin === 'custom' || (cur.state !== 'off' && cur.state !== 'failed') || this.activeJobFor(v.id))
        throw new AppError('CONFLICT', 'Esta posição mudou; recarregue', 409);
      this.setVersionQueued(v.id, payload);
      this.queue.enqueue({
        kind: 'video', resource: encoder === 'cpu' ? 'cpu' : 'gpu', targetType: 'version', targetId: v.id,
        playableId, payload, priority: PRIORITY.manual,
      });
      recordActivity(this.db, {
        actor, entity: 'version', entityId: v.id, action: 'activate', before: { state: v.state },
        after: { state: 'queued' }, summary: `Ativou a versão ${slot}`,
      });
    })();
    return this.toVersion(this.version(playableId, slot));
  }

  async deactivateVersion(playableId: number, slot: Slot, actor: string): Promise<Version> {
    if (slot === 'original') throw new AppError('VALIDATION', 'A versão original não pode ser desligada', 400);
    const v = this.version(playableId, slot);
    if (v.origin === 'custom') throw new AppError('CONFLICT', 'Apague o arquivo próprio para liberar esta posição', 409);
    if (v.state === 'off') return this.toVersion(v);
    await this.queue.cancelWhere("target_type = 'version' AND target_id = ?", v.id);
    this.db.transaction(() => {
      this.setVersionOff(v.id);
      recordActivity(this.db, {
        actor, entity: 'version', entityId: v.id, action: 'deactivate', before: { state: v.state },
        after: { state: 'off' }, summary: `Desativou a versão ${slot}`,
      });
    })();
    if (v.hls_dir) this.remove(v.hls_dir);
    return this.toVersion(this.version(playableId, slot));
  }

  updateAudioTrack(id: number, body: { enabled?: boolean; isDefault?: boolean; label?: string | null }, actor: string): AudioTrack {
    const before = this.db.prepare('SELECT * FROM audio_tracks WHERE id = ?').get(id) as AudioRow | undefined;
    if (!before) throw new AppError('NOT_FOUND', 'Faixa de áudio não encontrada', 404);
    this.db.transaction(() => {
      if (body.isDefault) this.db.prepare('UPDATE audio_tracks SET is_default = 0 WHERE source_id = ?').run(before.source_id);
      this.patch('audio_tracks', id, {
        enabled: body.enabled, is_default: body.isDefault, label: body.label === undefined ? undefined : cleanLabel(body.label),
      });
      const after = this.toAudio(this.db.prepare('SELECT * FROM audio_tracks WHERE id = ?').get(id) as AudioRow);
      recordActivity(this.db, {
        actor, entity: 'audio_track', entityId: id, action: 'update', before: this.toAudio(before), after,
        summary: `Alterou a faixa de áudio ${after.label ?? after.language}`,
      });
    })();
    return this.toAudio(this.db.prepare('SELECT * FROM audio_tracks WHERE id = ?').get(id) as AudioRow);
  }

  updateSubtitleTrack(
    id: number, body: { enabled?: boolean; isDefault?: boolean; forced?: boolean; label?: string | null }, actor: string,
  ): SubtitleTrack {
    const before = this.db.prepare('SELECT * FROM subtitle_tracks WHERE id = ?').get(id) as SubtitleRow | undefined;
    if (!before) throw new AppError('NOT_FOUND', 'Legenda não encontrada', 404);
    this.db.transaction(() => {
      if (body.isDefault) this.db.prepare('UPDATE subtitle_tracks SET is_default = 0 WHERE source_id = ?').run(before.source_id);
      this.patch('subtitle_tracks', id, {
        enabled: body.enabled, is_default: body.isDefault, forced: body.forced,
        label: body.label === undefined ? undefined : cleanLabel(body.label),
      });
      const after = this.toSubtitle(this.db.prepare('SELECT * FROM subtitle_tracks WHERE id = ?').get(id) as SubtitleRow);
      recordActivity(this.db, {
        actor, entity: 'subtitle_track', entityId: id, action: 'update', before: this.toSubtitle(before), after,
        summary: `Alterou a legenda ${after.label ?? after.language}`,
      });
    })();
    return this.toSubtitle(this.db.prepare('SELECT * FROM subtitle_tracks WHERE id = ?').get(id) as SubtitleRow);
  }

  // ───────────────────────────── leitura ─────────────────────────────

  getPlayable(id: number): PlayableDetail {
    const p = this.db.prepare('SELECT * FROM playables WHERE id = ?').get(id) as
      | { id: number; title_id: number; episode_id: number | null; created_at: string; updated_at: string } | undefined;
    if (!p) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
    const t = this.db.prepare('SELECT * FROM titles WHERE id = ?').get(p.title_id) as Record<string, unknown>;
    const sources = this.db.prepare('SELECT * FROM sources WHERE playable_id = ? ORDER BY id').all(id) as SourceRow[];
    const original = sources.find((s) => s.role === 'original');
    const ids = sources.map((s) => s.id);
    const inIds = ids.length ? ids.join(',') : 'NULL'; // ids inteiros vindos do banco
    // mesma condição do master(): sem versão pronta a URL daria 404
    const playing = new Set((this.db.prepare(
      "SELECT DISTINCT source_id FROM versions WHERE playable_id = ? AND state = 'ready' AND hls_dir IS NOT NULL",
    ).all(id) as { source_id: number }[]).map((r) => r.source_id));
    return {
      playable: { id: p.id, titleId: p.title_id, episodeId: p.episode_id, createdAt: p.created_at, updatedAt: p.updated_at },
      title: {
        id: t.id as number, kind: t.kind as PlayableDetail['title']['kind'], name: t.name as string,
        originalName: (t.original_name as string | null) ?? null, year: (t.year as number | null) ?? null,
        overview: (t.overview as string | null) ?? null,
        posterUrl: t.poster_path ? `${IMAGES_PREFIX}/${String(t.poster_path)}` : original?.poster_path ? mediaUrl(original.poster_path) : null,
        backdropUrl: t.backdrop_path ? `${IMAGES_PREFIX}/${String(t.backdrop_path)}` : null,
        genres: JSON.parse((t.genres as string | null) ?? '[]') as string[],
        tmdbId: (t.tmdb_id as number | null) ?? null, tmdbKind: (t.tmdb_kind as 'movie' | 'tv' | null) ?? null,
        runtime: (t.runtime as number | null) ?? null, createdAt: t.created_at as string, updatedAt: t.updated_at as string,
      },
      sources: sources.map((s) => ({
        id: s.id, playableId: s.playable_id, role: s.role, slot: s.slot, size: s.size,
        probe: s.probe ? (JSON.parse(s.probe) as unknown) : null, duration: s.duration, videoCodec: s.video_codec,
        width: s.width, height: s.height, pixFmt: s.pix_fmt, hdr: bool(s.hdr), createdAt: s.created_at, updatedAt: s.updated_at,
        masterUrl: playing.has(s.id) ? masterUrl(s) : null,
        thumbsUrl: s.thumbs_vtt_path ? mediaUrl(s.thumbs_vtt_path) : null,
        previewUrl: s.preview_path ? mediaUrl(s.preview_path) : null,
      })),
      versions: (this.db.prepare(
        "SELECT * FROM versions WHERE playable_id = ? ORDER BY CASE slot WHEN 'original' THEN 0 WHEN '2160p' THEN 1 WHEN '1080p' THEN 2 WHEN '720p' THEN 3 ELSE 4 END",
      ).all(id) as VersionRow[]).map((v) => this.toVersion(v)),
      audioTracks: (this.db.prepare(`SELECT * FROM audio_tracks WHERE source_id IN (${inIds}) ORDER BY source_id, stream_index`)
        .all() as AudioRow[]).map((a) => this.toAudio(a)),
      subtitleTracks: (this.db.prepare(`SELECT * FROM subtitle_tracks WHERE source_id IN (${inIds}) ORDER BY source_id, stream_index`)
        .all() as SubtitleRow[]).map((s) => this.toSubtitle(s)),
      activeJobs: this.jobsWhere("j.playable_id = ? AND j.state IN ('queued','running')", [id], 'j.id', 1000, 0).items,
    };
  }

  /** Master da fonte original (sem `sourceId`) ou de uma fonte custom. Nulo se não há versão pronta. */
  master(playableId: number, sourceId?: number): string | null {
    const src = (sourceId === undefined
      ? this.db.prepare("SELECT * FROM sources WHERE playable_id = ? AND role = 'original'").get(playableId)
      : this.db.prepare('SELECT * FROM sources WHERE id = ? AND playable_id = ?').get(sourceId, playableId)) as SourceRow | undefined;
    if (!src) return null;
    const versions = this.db.prepare(
      "SELECT * FROM versions WHERE source_id = ? AND state = 'ready' AND hls_dir IS NOT NULL",
    ).all(src.id) as (MasterVersion & VersionRow)[];
    if (!versions.length) return null;
    const audio = this.db.prepare(
      "SELECT * FROM audio_tracks WHERE source_id = ? AND enabled = 1 AND state = 'ready' AND rendition_dir IS NOT NULL ORDER BY stream_index",
    ).all(src.id) as MasterAudio[];
    const subs = this.db.prepare(
      "SELECT * FROM subtitle_tracks WHERE source_id = ? AND enabled = 1 AND state = 'ready' AND vtt_path IS NOT NULL ORDER BY stream_index",
    ).all(src.id) as MasterSubtitle[];
    return buildMaster(versions, audio, subs);
  }

  listJobs(q: { page: number; pageSize: number; state?: JobState; kind?: JobKind; playableId?: number }) {
    const filters = ([['j.state = ?', q.state], ['j.kind = ?', q.kind], ['j.playable_id = ?', q.playableId]] as const)
      .filter(([, v]) => v !== undefined);
    const where = filters.map(([sql]) => sql);
    const params = filters.map(([, v]) => v);
    // rodando, depois a fila na ordem em que vai rodar, depois o histórico mais recente
    const order = `CASE j.state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,
      CASE WHEN j.state IN ('running','queued') THEN -j.priority ELSE 0 END,
      CASE WHEN j.state IN ('running','queued') THEN j.id ELSE -j.id END`;
    return this.jobsWhere(where.join(' AND ') || '1', params, order, q.pageSize, (q.page - 1) * q.pageSize);
  }

  async cancelJob(id: number, actor: string): Promise<Job> {
    const before = this.queue.get(id);
    const job = await this.queue.cancel(id);
    recordActivity(this.db, {
      actor, entity: 'job', entityId: id, action: 'cancel', before: { state: before?.state }, after: { state: job.state },
      summary: `Cancelou ${this.label(id)}`,
    });
    return this.toJob(job);
  }

  retryJob(id: number, actor: string): Job {
    const before = this.queue.get(id);
    if (before) this.assertJobStillValid(before);
    if (before?.kind === 'video' && before.target_id) {
      const v = this.db.prepare('SELECT origin FROM versions WHERE id = ?').get(before.target_id) as { origin: VersionOrigin | null } | undefined;
      // o job antigo de uma posição gerada não pode passar por cima do arquivo próprio enviado depois
      if (v?.origin === 'custom' && (JSON.parse(before.payload!) as VideoPayload).origin !== 'custom')
        throw new AppError('CONFLICT', 'Esta posição agora usa um arquivo próprio', 409);
    }
    const job = this.db.transaction(() => {
      const j = this.queue.retry(id);
      recordActivity(this.db, {
        actor, entity: 'job', entityId: id, action: 'retry', before: { state: before?.state }, after: { state: j.state },
        summary: `Tentou de novo ${this.label(id)}`,
      });
      return j;
    })();
    return this.toJob(job);
  }

  // ───────────────────────────── executores ─────────────────────────────

  private probeHandler(): JobHandler {
    return {
      run: async (job, ctx) => {
        const src = this.source(job.target_id!);
        const json = await ffprobeJson(this.input(src), [], ctx.signal);
        const parsed = parseProbe(json);
        if (!isVideoContainer(parsed.container)) throw new Error(`Formato de arquivo não aceito: ${parsed.container || 'desconhecido'}`);
        if (!parsed.video) throw new Error('O arquivo não tem faixa de vídeo');
        applyProbe(this.db, src.id, json, parsed);
        const encoder = await this.encoderOrDetect();
        // cancelado durante a detecção do codificador (ex.: título apagado): não enfileira os derivados
        if (ctx.signal.aborted) throw new CanceledError();
        this.prepareSource(this.source(src.id), parsed, encoder, (JSON.parse(job.payload ?? '{}') as ProbePayload).reactivate ?? []);
      },
      settle: (job, outcome, error) => {
        if (outcome === 'done') return;
        const src = this.db.prepare('SELECT * FROM sources WHERE id = ?').get(job.target_id) as SourceRow | undefined;
        if (!src) return;
        // sem análise não há o que regerar: as posições da troca da original não podem ficar `queued`
        for (const s of (JSON.parse(job.payload ?? '{}') as ProbePayload).reactivate ?? []) {
          const rv = this.db.prepare('SELECT * FROM versions WHERE playable_id = ? AND slot = ?').get(src.playable_id, s) as VersionRow | undefined;
          if (rv && rv.origin !== 'custom' && rv.state === 'queued' && rv.source_id === src.id) this.setVersionOff(rv.id);
        }
        this.db.prepare("UPDATE versions SET state = 'failed', error = ?, updated_at = ? WHERE playable_id = ? AND slot = ?")
          .run(outcome === 'canceled' ? 'Cancelado' : `Falha ao analisar o arquivo: ${error ?? ''}`.trim(), now(),
            src.playable_id, src.role === 'original' ? 'original' : src.slot);
      },
    };
  }

  /** Depois do probe: vídeo da versão da fonte, cada faixa, legendas suportadas, miniaturas e prévia (§7.1). */
  private prepareSource(src: SourceRow, parsed: ParsedProbe, encoder: Encoder, reactivate: Slot[]): void {
    const video = parsed.video!;
    const slot: Slot = src.role === 'original' ? 'original' : src.slot!;
    const copy = slot === 'original' && isCopyable(video);
    const origin: VersionOrigin = src.role === 'custom' ? 'custom' : copy ? 'passthrough' : 'generated';
    const encodeResource = encoder === 'cpu' ? 'cpu' : 'gpu';
    const base = { playableId: src.playable_id, priority: PRIORITY.original };
    this.db.transaction(() => {
      const v = this.version(src.playable_id, slot);
      const payload: VideoPayload = { slot, sourceId: src.id, origin };
      this.setVersionQueued(v.id, payload);
      this.queue.enqueue({ ...base, kind: 'video', resource: copy ? 'io' : encodeResource, targetType: 'version', targetId: v.id, payload });
      for (const a of this.db.prepare('SELECT id FROM audio_tracks WHERE source_id = ?').all(src.id) as { id: number }[])
        this.queue.enqueue({ ...base, kind: 'audio', resource: 'cpu', targetType: 'audio_track', targetId: a.id });
      for (const s of this.db.prepare('SELECT id FROM subtitle_tracks WHERE source_id = ? AND supported = 1').all(src.id) as { id: number }[])
        this.queue.enqueue({ ...base, kind: 'subtitle', resource: 'cpu', targetType: 'subtitle_track', targetId: s.id });
      this.queue.enqueue({ ...base, kind: 'thumbnails', resource: 'cpu', targetType: 'source', targetId: src.id });
      this.queue.enqueue({ ...base, kind: 'preview', resource: encodeResource, targetType: 'source', targetId: src.id });
      if (src.role !== 'original') return;
      const allowed = generatableSlots(video.width, video.height);
      for (const s of reactivate) {
        if (s === 'original') continue;
        const rv = this.version(src.playable_id, s);
        if (rv.origin === 'custom') continue;
        // a fonte nova não comporta a posição: sem job ela ficaria `queued` para sempre
        if (!allowed.includes(s)) {
          this.setVersionOff(rv.id);
          continue;
        }
        const p: VideoPayload = { slot: s, sourceId: src.id, origin: 'generated' };
        this.setVersionQueued(rv.id, p);
        this.queue.enqueue({ ...base, priority: PRIORITY.manual, kind: 'video', resource: encodeResource, targetType: 'version', targetId: rv.id, payload: p });
      }
    })();
  }

  private videoHandler(): JobHandler {
    return {
      started: (job) => this.db.prepare("UPDATE versions SET state = 'processing', updated_at = ? WHERE id = ?").run(now(), job.target_id),
      run: async (job, ctx) => {
        const { slot, sourceId } = JSON.parse(job.payload!) as VideoPayload;
        const src = this.source(sourceId);
        const video = this.videoInfo(src);
        const original = this.db.prepare("SELECT * FROM sources WHERE playable_id = ? AND role = 'original'").get(src.playable_id) as SourceRow | undefined;
        // geradas a partir de original copiada seguem os quadros-chave da fonte; o resto, GOP fixo de 2 s (§7.2)
        const keyframes = slot !== 'original' && src.role === 'original' && original?.probe && isCopyable(this.videoInfo(original))
          ? 'source' : 'gop2';
        const rel = `${src.playable_id}/${src.id}/video/${slot}`;
        const outDir = this.fresh(rel);
        const encoder = await this.encoderOrDetect();
        const sourceBitrate = src.duration ? (statSync(this.input(src)).size * 8) / src.duration : null;
        const run = (allowGpu: boolean) => {
          const plan = planVideo({ input: this.input(src), outDir, video, slot, encoder, keyframes, allowGpu, sourceBitrate });
          return runFfmpeg(plan.args, this.runOpts(ctx, src.duration)).then(() => plan);
        };
        let plan;
        try {
          plan = await run(true);
        } catch (err) {
          // decodificar/escalar na GPU falhou nesta fonte: refaz tudo na CPU (codificação continua no hardware)
          if (ctx.signal.aborted || !planVideo({ input: '', outDir, video, slot, encoder, keyframes }).gpu) throw err;
          this.opts.log?.error({ err, jobId: job.id }, 'pipeline na GPU falhou; refazendo com decodificação na CPU');
          plan = await run(false);
        }
        const init = parseProbe(await ffprobeJson(path.join(outDir, 'init.mp4'), [], ctx.signal)).video;
        const { average, peak } = measureHls(outDir);
        this.db.prepare(
          'UPDATE versions SET codec = ?, width = ?, height = ?, bitrate = ?, peak_bitrate = ?, hls_dir = ?, updated_at = ? WHERE id = ?',
        ).run(avc1(init?.profile, init?.level), init?.width ?? plan.width, init?.height ?? plan.height, average, peak, rel, now(), job.target_id);
      },
      settle: (job, outcome, error) => {
        const v = this.db.prepare('SELECT * FROM versions WHERE id = ?').get(job.target_id) as VersionRow | undefined;
        if (!v) return;
        if (outcome === 'done') {
          this.db.prepare("UPDATE versions SET state = 'ready', error = NULL, updated_at = ? WHERE id = ?").run(now(), v.id);
        } else if (outcome === 'canceled' && v.slot !== 'original' && v.origin === 'generated') {
          this.setVersionOff(v.id);
          this.remove(`${v.playable_id}/${(JSON.parse(job.payload!) as VideoPayload).sourceId}/video/${v.slot}`);
        } else {
          this.db.prepare("UPDATE versions SET state = 'failed', error = ?, updated_at = ? WHERE id = ?")
            .run(outcome === 'canceled' ? 'Cancelado' : error, now(), v.id);
        }
      },
      requeued: (job) => {
        if (job.target_id) this.setVersionQueued(job.target_id, JSON.parse(job.payload!) as VideoPayload);
      },
    };
  }

  private audioHandler(): JobHandler {
    return this.trackHandler('audio_tracks', async (job, ctx) => {
      const t = this.db.prepare('SELECT * FROM audio_tracks WHERE id = ?').get(job.target_id) as AudioRow | undefined;
      if (!t) throw new Error('A faixa foi removida');
      const src = this.source(t.source_id);
      const info = parseProbe(JSON.parse(src.probe!)).audio.find((a) => a.streamIndex === t.stream_index);
      const rel = `${src.playable_id}/${src.id}/audio/${t.id}`;
      const outDir = this.fresh(rel);
      const plan = planAudio({ input: this.input(src), outDir, streamIndex: t.stream_index, codec: info?.codec ?? t.codec,
        profile: info?.profile ?? null, channels: t.channels });
      await runFfmpeg(plan.args, this.runOpts(ctx, src.duration));
      this.db.prepare('UPDATE audio_tracks SET rendition_dir = ?, updated_at = ? WHERE id = ?').run(rel, now(), t.id);
    });
  }

  private subtitleHandler(): JobHandler {
    return this.trackHandler('subtitle_tracks', async (job, ctx) => {
      const t = this.db.prepare('SELECT * FROM subtitle_tracks WHERE id = ?').get(job.target_id) as SubtitleRow | undefined;
      if (!t) throw new Error('A legenda foi removida');
      const src = this.source(t.source_id);
      const dir = `${src.playable_id}/${src.id}/subs`;
      mkdirSync(this.abs(dir), { recursive: true });
      const rel = `${dir}/${t.id}.vtt`;
      await runFfmpeg(planSubtitle(this.input(src), t.stream_index, this.abs(rel)), this.runOpts(ctx, src.duration));
      writeFileSync(this.abs(`${dir}/${t.id}.m3u8`), subtitlePlaylist(`${t.id}.vtt`, src.duration ?? 1));
      this.db.prepare('UPDATE subtitle_tracks SET vtt_path = ?, updated_at = ? WHERE id = ?').run(rel, now(), t.id);
    });
  }

  private trackHandler(table: 'audio_tracks' | 'subtitle_tracks', run: JobHandler['run']): JobHandler {
    const set = (id: number | null, state: string) =>
      this.db.prepare(`UPDATE ${table} SET state = ?, updated_at = ? WHERE id = ?`).run(state, now(), id);
    return {
      run,
      started: (job) => set(job.target_id, 'processing'),
      settle: (job, outcome) => set(job.target_id, outcome === 'done' ? 'ready' : 'failed'),
      requeued: (job) => set(job.target_id, 'queued'),
    };
  }

  private thumbnailsHandler(): JobHandler {
    return {
      run: async (job, ctx) => {
        const src = this.source(job.target_id!);
        const video = this.videoInfo(src);
        const duration = src.duration ?? 1;
        const rel = `${src.playable_id}/${src.id}/thumbs`;
        const dir = this.fresh(rel);
        await runFfmpeg(planThumbs(this.input(src), dir, video), { signal: ctx.signal, onSpawn: ctx.setPid });
        writeFileSync(path.join(dir, 'thumbs.vtt'), thumbsVtt(duration, video));
        const poster = `${src.playable_id}/${src.id}/poster.jpg`;
        await runFfmpeg(planPoster(this.input(src), this.abs(poster), video, duration), { signal: ctx.signal, onSpawn: ctx.setPid });
        this.db.prepare('UPDATE sources SET thumbs_vtt_path = ?, poster_path = ?, updated_at = ? WHERE id = ?')
          .run(`${rel}/thumbs.vtt`, poster, now(), src.id);
      },
    };
  }

  private previewHandler(): JobHandler {
    return {
      run: async (job, ctx) => {
        const src = this.source(job.target_id!);
        const rel = `${src.playable_id}/${src.id}/preview.mp4`;
        mkdirSync(path.dirname(this.abs(rel)), { recursive: true });
        const encoder = await this.encoderOrDetect();
        const duration = src.duration ?? 1;
        await runFfmpeg(planPreview(this.input(src), this.abs(rel), this.videoInfo(src), duration, encoder),
          this.runOpts(ctx, duration >= 16 ? 12 : Math.min(duration, 12)));
        this.db.prepare('UPDATE sources SET preview_path = ?, updated_at = ? WHERE id = ?').run(rel, now(), src.id);
      },
    };
  }

  // ───────────────────────────── apoio ─────────────────────────────

  private async encoderOrDetect(): Promise<Encoder> {
    this.encoderReady ??= detectEncoder(this.opts.config.HW_ENCODER).then((e) => (this.encoderValue = e));
    return this.encoderReady;
  }

  private runOpts(ctx: Parameters<JobHandler['run']>[1], duration: number | null): RunOptions {
    return { duration, signal: ctx.signal, onSpawn: ctx.setPid, onProgress: ctx.progress };
  }

  private source(id: number): SourceRow {
    const s = this.db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as SourceRow | undefined;
    if (!s) throw new AppError('NOT_FOUND', 'Fonte não encontrada', 404);
    return s;
  }

  private version(playableId: number, slot: Slot): VersionRow {
    const v = this.db.prepare('SELECT * FROM versions WHERE playable_id = ? AND slot = ?').get(playableId, slot) as VersionRow | undefined;
    if (!v) throw new AppError('NOT_FOUND', 'Versão não encontrada', 404);
    return v;
  }

  private videoInfo(src: SourceRow): VideoInfo {
    const v = src.probe ? parseProbe(JSON.parse(src.probe)).video : null;
    if (!v) throw new Error('A fonte ainda não foi analisada');
    return v;
  }

  /** O arquivo da fonte; o banco guarda o caminho relativo a DATA_DIR (absoluto também é aceito). */
  private input(src: SourceRow): string {
    return path.resolve(this.opts.config.DATA_DIR, src.path);
  }

  /** Pastas de mídia só se montam com ids inteiros e slots do enum; a checagem garante que nunca saem de DATA_DIR/media. */
  private abs(rel: string): string {
    const full = path.resolve(this.mediaRoot, ...rel.split('/'));
    if (!full.startsWith(this.mediaRoot + path.sep)) throw new Error(`Caminho de mídia fora da pasta: ${rel}`);
    return full;
  }

  private fresh(rel: string): string {
    const dir = this.abs(rel);
    // no Windows o FFmpeg recém-morto (taskkill é assíncrono) ainda segura arquivos por instantes
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private remove(rel: string): void {
    rmSync(this.abs(rel), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  /** Playable, alvo e fonte do job precisam existir: refazer um trabalho órfão estouraria um gatilho do banco (500). */
  private assertJobStillValid(job: JobRow): void {
    const exists = (table: string, id: number | null) => this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;
    const table = { source: 'sources', version: 'versions', audio_track: 'audio_tracks', subtitle_track: 'subtitle_tracks' } as const;
    if (job.playable_id === null || (job.target_type && !exists(table[job.target_type], job.target_id))
      || (job.kind === 'video' && !exists('sources', (JSON.parse(job.payload!) as VideoPayload).sourceId)))
      throw new AppError('CONFLICT', 'Este trabalho não vale mais', 409);
  }

  private activeJobFor(versionId: number): boolean {
    return Boolean(this.db.prepare(
      "SELECT 1 FROM jobs WHERE target_type = 'version' AND target_id = ? AND state IN ('queued','running')",
    ).get(versionId));
  }

  private setVersionQueued(id: number, p: VideoPayload): void {
    this.db.prepare(
      "UPDATE versions SET state = 'queued', origin = ?, source_id = ?, error = NULL, updated_at = ? WHERE id = ?",
    ).run(p.origin, p.sourceId, now(), id);
  }

  private setVersionOff(id: number): void {
    this.db.prepare(
      `UPDATE versions SET state = 'off', origin = NULL, source_id = NULL, hls_dir = NULL, codec = NULL, width = NULL,
       height = NULL, bitrate = NULL, peak_bitrate = NULL, error = NULL, updated_at = ? WHERE id = ?`,
    ).run(now(), id);
  }

  /** UPDATE só dos campos informados (nomes de coluna fixos no código, nunca vindos da entrada). */
  private patch(table: 'audio_tracks' | 'subtitle_tracks', id: number, fields: Record<string, boolean | string | null | undefined>) {
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
    if (!entries.length) return;
    const sets = entries.map(([k]) => `${k} = ?`).join(', ');
    const values = entries.map(([, v]) => (typeof v === 'boolean' ? +v : v));
    this.db.prepare(`UPDATE ${table} SET ${sets}, updated_at = ? WHERE id = ?`).run(...values, now(), id);
  }

  private jobsWhere(where: string, params: unknown[], order: string, limit: number, offset: number) {
    const from = `FROM jobs j
      LEFT JOIN playables p ON p.id = j.playable_id
      LEFT JOIN titles t ON t.id = p.title_id
      LEFT JOIN episodes e ON e.id = p.episode_id
      LEFT JOIN seasons se ON se.id = e.season_id
      LEFT JOIN versions v ON j.target_type = 'version' AND v.id = j.target_id
      LEFT JOIN audio_tracks a ON j.target_type = 'audio_track' AND a.id = j.target_id
      LEFT JOIN subtitle_tracks st ON j.target_type = 'subtitle_track' AND st.id = j.target_id
      WHERE ${where}`;
    const rows = this.db.prepare(
      `SELECT j.*, t.name title_name, se.number season_no, e.number episode_no, v.slot v_slot, a.language a_lang, st.language s_lang
       ${from} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset) as JobLabelRow[];
    const { total } = this.db.prepare(`SELECT count(*) total ${from}`).get(...params) as { total: number };
    return { items: rows.map((r) => this.toJob(r, jobLabel(r))), total };
  }

  private label(id: number): string {
    return this.jobsWhere('j.id = ?', [id], 'j.id', 1, 0).items[0]?.label ?? `job ${id}`;
  }

  private toJob(j: JobRow, label?: string): Job {
    return {
      id: j.id, kind: j.kind, resource: j.resource, state: j.state, progress: j.progress, fps: j.fps,
      etaSeconds: j.eta_seconds, payload: j.payload ? (JSON.parse(j.payload) as unknown) : null, error: j.error,
      pid: j.pid, attempts: j.attempts, startedAt: j.started_at, finishedAt: j.finished_at, targetType: j.target_type,
      targetId: j.target_id, playableId: j.playable_id, label: label ?? this.label(j.id),
      createdAt: j.created_at, updatedAt: j.updated_at,
    };
  }

  private toVersion(v: VersionRow): Version {
    return {
      id: v.id, playableId: v.playable_id, slot: v.slot, state: v.state, origin: v.origin, sourceId: v.source_id,
      codec: v.codec, width: v.width, height: v.height, bitrate: v.bitrate, error: v.error,
      createdAt: v.created_at, updatedAt: v.updated_at,
    };
  }

  private toAudio(a: AudioRow): AudioTrack {
    return {
      id: a.id, sourceId: a.source_id, streamIndex: a.stream_index, language: a.language, label: a.label, codec: a.codec,
      channels: a.channels, isOriginal: bool(a.is_original), enabled: bool(a.enabled), isDefault: bool(a.is_default),
      state: a.state, createdAt: a.created_at, updatedAt: a.updated_at,
    };
  }

  private toSubtitle(s: SubtitleRow): SubtitleTrack {
    return {
      id: s.id, sourceId: s.source_id, streamIndex: s.stream_index, language: s.language, label: s.label, format: s.format,
      forced: bool(s.forced), enabled: bool(s.enabled), isDefault: bool(s.is_default), supported: bool(s.supported),
      vttUrl: s.vtt_path ? mediaUrl(s.vtt_path) : null, state: s.state, createdAt: s.created_at, updatedAt: s.updated_at,
    };
  }
}

export const masterUrl = (s: { id: number; playable_id: number; role: string }) =>
  s.role === 'original'
    ? `/api/v1/playables/${s.playable_id}/master.m3u8`
    : `/api/v1/playables/${s.playable_id}/sources/${s.id}/master.m3u8`;

/** "Jogos Vorazes — 720p", "Série T1E3 — áudio por". */
function jobLabel(r: JobLabelRow): string {
  const who = r.title_name
    ? r.episode_no !== null ? `${r.title_name} T${r.season_no ?? '?'}E${r.episode_no}` : r.title_name
    : 'Item removido';
  const what = r.kind === 'video' && r.v_slot ? (r.v_slot === 'original' ? 'versão original' : r.v_slot)
    : r.kind === 'audio' && r.a_lang ? `áudio ${r.a_lang}`
      : r.kind === 'subtitle' && r.s_lang ? `legenda ${r.s_lang}`
        : KIND_LABEL[r.kind];
  return `${who} — ${what}`;
}

export const createMedia = (opts: MediaOptions) => new MediaService(opts);
