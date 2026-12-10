import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  generatableSlots, SUBTITLE_MAX_BYTES, type AudioTrack, type Job, type JobKind, type JobState, type JobTargetType, type PlayableDetailSchema,
  type Slot, type SubtitleTrack, type Version, type VersionOrigin,
} from '@friend-cine/shared';
import type { z } from 'zod';
import { recordActivity } from '../activity.js';
import { orConflict } from '../catalog/conflict.js';
import { lockPlayable, NOT_CUSTOM, toPlayable, toTitle, TITLE_INCLUDE, type Tx } from '../catalog/mappers.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import type {
  AudioTrack as AudioRow, Prisma, Source as SourceRow, SubtitleTrack as SubtitleRow, Version as VersionRow,
} from '../generated/mysql/client.js';
import {
  JobQueue, PRIORITY, toRow, type EnqueueInput, type JobEvent, type JobHandler, type JobRow, type QueueOptions,
} from '../jobs/queue.js';
import { detectEncoder, type Encoder } from './encoder.js';
import { CanceledError, ffprobeJson, runFfmpeg, type RunOptions } from './ffmpeg.js';
import { avc1, buildMaster, measureHls } from './hls.js';
import type { MediaLink } from '../mediaserver/links.js';
import { assToWebVtt, isForcedName, toWebVtt } from './subtitle-file.js';
import { applyProbe, cleanLabel, isVideoContainer, parseProbe, type ParsedProbe, type VideoInfo } from './probe.js';
import {
  isCopyable, planAudio, planPoster, planPreview, planSubtitle, planThumbs, planVideo, subtitlePlaylist, thumbsVtt,
} from './plan.js';
import type { Actor } from '../actor.js';

type PlayableDetail = z.infer<typeof PlayableDetailSchema>;

interface JobLabelInfo {
  kind: JobKind; titleName: string | null; seasonNo: number | null; episodeNo: number | null;
  vSlot: string | null; aLang: string | null; sLang: string | null;
}
interface JobSegment { where: Prisma.JobWhereInput; orderBy: Prisma.JobOrderByWithRelationInput[] }

interface VideoPayload { slot: Slot; sourceId: number; origin: VersionOrigin }
interface ProbePayload { reactivate?: Slot[] }

export interface MediaOptions {
  db: Db;
  config: Config;
  log?: QueueOptions['log'];
  limits?: QueueOptions['limits'];
  lowDisk?: QueueOptions['lowDisk'];
  /** para testes: pula a detecção */
  encoder?: Encoder;
}

/** Pasta, dentro de media/<playable>/, das legendas enviadas (o nome do arquivo é um UUID). */
export const UPLOADED_SUBS_DIR = 'legendas';
/** Legenda enviada tem `stream_index` nulo: vai por último, depois das extraídas. */
const SUB_ORDER = [{ streamIndex: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }] as const;

const now = () => new Date();
const bool = (n: number) => n === 1;
const ACTIVE = ['queued', 'running'];
const SLOT_ORDER: Record<string, number> = { original: 0, '2160p': 1, '1080p': 2, '720p': 3 };
/** rótulo do job: título, temporada e episódio do playable */
const LABEL_INCLUDE = {
  playable: { select: { title: { select: { name: true } }, episode: { select: { number: true, season: { select: { number: true } } } } } },
} satisfies Prisma.JobInclude;

/**
 * A versão do job de vídeo, só se ela ainda for do mesmo tipo do job: um job de posição gerada (refeito, por exemplo)
 * nunca escreve numa versão que virou arquivo próprio no meio-tempo, e vice-versa.
 */
const ownVersion = (job: JobRow): Prisma.VersionWhereInput =>
  ({ id: job.target_id!, ...((job.payload as VideoPayload).origin === 'custom' ? { origin: 'custom' } : NOT_CUSTOM) });

/**
 * Versão que dá para assistir: pronta, com o HLS gravado, numa fonte cujo áudio não está mais por vir. Libera com alguma
 * faixa ligada pronta ou sem nenhuma ligada na fila ou convertendo (sem áudio, todas desligadas ou todas falharam: toca
 * mudo); com áudio ligado ainda a caminho, esperar evita a sala muda (o player não relê o master). O master, o `masterUrl`
 * e quem decide se a sala abre usam esta condição.
 */
export const WATCHABLE_VERSION = {
  state: 'ready',
  hlsDir: { not: null },
  source: {
    OR: [
      { audioTracks: { some: { enabled: 1, state: 'ready', renditionDir: { not: null } } } },
      { audioTracks: { none: { enabled: 1, state: { in: ['queued', 'processing'] } } } },
    ],
  },
} satisfies Prisma.VersionWhereInput;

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
      lowDisk: opts.lowDisk,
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

  /** Só resolve depois da recuperação da fila: quem abre o HTTP espera por ele, para nada cancelar antes. */
  async start(): Promise<void> {
    mkdirSync(this.mediaRoot, { recursive: true });
    this.encoderReady ??= detectEncoder(this.opts.config.HW_ENCODER).then((e) => (this.encoderValue = e));
    await this.queue.start();
  }

  close(): Promise<void> {
    return this.queue.close();
  }

  // ───────────────────────────── entrada do catálogo ─────────────────────────────

  /** Fonte nova chegou (upload, importar/, custom ou troca da original): analisa e prepara. */
  async sourceAdded(sourceId: number, opts: { reactivate?: Slot[] } = {}): Promise<Job> {
    const src = await this.source(sourceId);
    const payload: ProbePayload = opts.reactivate?.length ? { reactivate: opts.reactivate } : {};
    return this.toLabeledJob(await this.queue.enqueue({
      kind: 'probe', resource: 'io', targetType: 'source', targetId: sourceId, playableId: src.playableId,
      payload, priority: PRIORITY.original,
    }));
  }

  /**
   * Gancho `beforeDeleteMedia` do catálogo: só cancela os jobs e espera os processos. Não apaga nada, porque o catálogo
   * ainda pode desistir (409) e é ele quem remove a mídia derivada depois do commit.
   */
  async cancelFor({ playableIds, sourceIds }: { playableIds: number[]; sourceIds: number[] }): Promise<void> {
    for (const id of playableIds) await this.queue.cancelWhere({ playableId: id });
    for (const id of sourceIds) await this.cancelSourceJobs(id);
  }

  private async cancelSourceJobs(sourceId: number): Promise<void> {
    const ids = (rows: { id: number }[]) => ({ in: rows.map((r) => r.id) });
    const select = { id: true } as const;
    const [audio, subs, versions] = await Promise.all([
      this.db.audioTrack.findMany({ where: { sourceId }, select }),
      this.db.subtitleTrack.findMany({ where: { sourceId }, select }),
      this.db.version.findMany({ where: { sourceId }, select }),
    ]);
    await this.queue.cancelWhere({
      OR: [
        { targetType: 'source', targetId: sourceId },
        { targetType: 'audio_track', targetId: ids(audio) },
        { targetType: 'subtitle_track', targetId: ids(subs) },
        { targetType: 'version', targetId: ids(versions) },
      ],
    });
  }

  // ───────────────────────────── posições e faixas ─────────────────────────────

  async activateVersion(playableId: number, slot: Slot, actor: Actor): Promise<Version> {
    if (slot === 'original') throw new AppError('VALIDATION', 'A versão original é preparada automaticamente', 400);
    const v = await this.version(playableId, slot);
    if (v.origin === 'custom') throw new AppError('CONFLICT', 'Esta posição usa um arquivo próprio', 409);
    if (v.state !== 'off' && v.state !== 'failed') return this.toVersion(v);
    const src = await this.db.source.findFirst({ where: { playableId, role: 'original' } });
    if (!src?.width || !src.height) throw new AppError('CONFLICT', 'A fonte original ainda não foi analisada', 409);
    if (!generatableSlots(src.width, src.height).includes(slot as Exclude<Slot, 'original'>))
      throw new AppError('CONFLICT', 'Posição acima da resolução da fonte: envie um arquivo próprio', 409);
    const encoder = await this.encoderOrDetect();
    const payload: VideoPayload = { slot, sourceId: src.id, origin: 'generated' };
    const changed = new AppError('CONFLICT', 'A original mudou, tente de novo', 409);
    const job = await orConflict('Esta posição mudou; recarregue', () => this.db.$transaction(async (tx) => {
      // trava o playable e só então relê: outra ativação, um arquivo próprio ou a troca da original esperam aqui
      if (!(await lockPlayable(tx, playableId))) throw changed;
      // a original pode ter sido trocada ou apagada durante o await: confere id e path
      const original = await tx.source.findFirst({ where: { playableId, role: 'original' }, select: { id: true, path: true } });
      if (original?.id !== src.id || original.path !== src.path) throw changed;
      // idem para outra requisição que ativou ou enviou arquivo próprio nesse meio-tempo
      const cur = await this.version(playableId, slot, tx);
      if (cur.origin === 'custom' || (cur.state !== 'off' && cur.state !== 'failed') || (await this.activeJobFor(tx, cur.id)))
        throw new AppError('CONFLICT', 'Esta posição mudou; recarregue', 409);
      await this.setVersionQueued(tx, cur.id, payload);
      const j = await this.queue.enqueue({
        kind: 'video', resource: encoder === 'cpu' ? 'cpu' : 'gpu', targetType: 'version', targetId: cur.id,
        playableId, payload, priority: PRIORITY.manual,
      }, tx);
      await recordActivity(tx, {
        actor, entity: 'version', entityId: cur.id, action: 'activate', before: { state: cur.state },
        after: { state: 'queued' }, summary: `Ativou a versão ${slot}`,
      });
      return j;
    }));
    this.queue.enqueued([job]);
    return this.toVersion(await this.version(playableId, slot));
  }

  /** Põe de novo na fila as miniaturas e a prévia da fonte; os arquivos novos saem com nome novo (cache do navegador e da Cloudflare). */
  async refreshThumbnails(sourceId: number, actor: Actor): Promise<Job[]> {
    const src = await this.source(sourceId);
    if (!src.width || !src.height) throw new AppError('CONFLICT', 'Este arquivo ainda não foi analisado', 409);
    const encoder = await this.encoderOrDetect();
    const rows = await orConflict('Esta fonte mudou; recarregue', () => this.db.$transaction(async (tx) => {
      await lockPlayable(tx, src.playableId);
      await this.source(sourceId, tx);
      const active = await tx.job.findFirst({
        where: { kind: { in: ['thumbnails', 'preview', 'probe'] }, targetType: 'source', targetId: sourceId, state: { in: ACTIVE } }, select: { id: true },
      });
      if (active) throw new AppError('CONFLICT', 'Miniaturas e prévia já estão na fila', 409);
      const base = { playableId: src.playableId, targetType: 'source', targetId: sourceId, priority: PRIORITY.manual } as const;
      const out = [
        await this.queue.enqueue({ ...base, kind: 'thumbnails', resource: 'cpu' }, tx),
        await this.queue.enqueue({ ...base, kind: 'preview', resource: encoder === 'cpu' ? 'cpu' : 'gpu' }, tx),
      ];
      await recordActivity(tx, {
        actor, entity: 'source', entityId: sourceId, action: 'update', before: null, after: null, summary: 'Pediu para refazer miniaturas e prévia',
      });
      return out;
    }));
    this.queue.enqueued(rows);
    return Promise.all(rows.map((j) => this.toLabeledJob(j)));
  }

  async deactivateVersion(playableId: number, slot: Slot, actor: Actor): Promise<Version> {
    if (slot === 'original') throw new AppError('VALIDATION', 'A versão original não pode ser desligada', 400);
    const v = await this.version(playableId, slot);
    if (v.origin === 'custom') throw new AppError('CONFLICT', 'Apague o arquivo próprio para liberar esta posição', 409);
    if (v.state === 'off') return this.toVersion(v);
    await this.queue.cancelWhere({ targetType: 'version', targetId: v.id });
    const hlsDir = await this.db.$transaction(async (tx) => {
      // trava o playable e relê: uma ativação ou um arquivo próprio depois do cancelamento não podem ser desligados às cegas
      await lockPlayable(tx, playableId);
      const cur = await this.version(playableId, slot, tx);
      if (cur.origin === 'custom') throw new AppError('CONFLICT', 'Apague o arquivo próprio para liberar esta posição', 409);
      if (await this.activeJobFor(tx, cur.id)) throw new AppError('CONFLICT', 'Esta posição mudou; recarregue', 409);
      await this.setVersionOff(tx, cur.id);
      await recordActivity(tx, {
        actor, entity: 'version', entityId: cur.id, action: 'deactivate', before: { state: v.state },
        after: { state: 'off' }, summary: `Desativou a versão ${slot}`,
      });
      return cur.hlsDir ?? v.hlsDir;
    });
    if (hlsDir) this.remove(hlsDir);
    return this.toVersion(await this.version(playableId, slot));
  }

  async updateAudioTrack(id: number, body: { enabled?: boolean; isDefault?: boolean; label?: string | null; language?: string }, actor: Actor): Promise<AudioTrack> {
    const before = await this.db.audioTrack.findUnique({ where: { id } });
    const notFound = () => new AppError('NOT_FOUND', 'Faixa de áudio não encontrada', 404);
    if (!before) throw notFound();
    const data = fields({ enabled: body.enabled, isDefault: body.isDefault, language: body.language, label: body.label === undefined ? undefined : cleanLabel(body.label) });
    return this.db.$transaction(async (tx) => {
      if (body.isDefault) await tx.audioTrack.updateMany({ where: { sourceId: before.sourceId }, data: { isDefault: 0 } });
      if (data) await tx.audioTrack.updateMany({ where: { id }, data });
      const row = await tx.audioTrack.findUnique({ where: { id } });
      if (!row) throw notFound(); // a fonte foi trocada no meio-tempo
      const after = this.toAudio(row);
      await recordActivity(tx, {
        actor, entity: 'audio_track', entityId: id, action: 'update', before: this.toAudio(before), after,
        summary: `Alterou a faixa de áudio ${after.label ?? after.language}`,
      });
      return after;
    });
  }

  async updateSubtitleTrack(
    id: number, body: { enabled?: boolean; isDefault?: boolean; forced?: boolean; label?: string | null; language?: string }, actor: Actor,
  ): Promise<SubtitleTrack> {
    const before = await this.db.subtitleTrack.findUnique({ where: { id } });
    const notFound = () => new AppError('NOT_FOUND', 'Legenda não encontrada', 404);
    if (!before) throw notFound();
    const data = fields({
      enabled: body.enabled, isDefault: body.isDefault, forced: body.forced, language: body.language,
      label: body.label === undefined ? undefined : cleanLabel(body.label),
    });
    return this.db.$transaction(async (tx) => {
      if (body.isDefault) await tx.subtitleTrack.updateMany({ where: { sourceId: before.sourceId }, data: { isDefault: 0 } });
      if (data) await tx.subtitleTrack.updateMany({ where: { id }, data });
      const row = await tx.subtitleTrack.findUnique({ where: { id } });
      if (!row) throw notFound();
      const after = this.toSubtitle(row, null);
      await recordActivity(tx, {
        actor, entity: 'subtitle_track', entityId: id, action: 'update', before: this.toSubtitle(before, null), after,
        summary: `Alterou a legenda ${after.label ?? after.language}`,
      });
      return after;
    });
  }

  /** Legenda .srt/.vtt enviada pelo dono: vira WebVTT em `media/<playable>/legendas/`, sem passar pela fila. */
  async addSubtitle(
    sourceId: number, body: { filename: string; language: string; label: string | null; content: string }, actor: Actor,
  ): Promise<SubtitleTrack> {
    const ext = path.extname(body.filename).slice(1).toLowerCase();
    if (ext !== 'srt' && ext !== 'vtt') throw new AppError('VALIDATION', 'Envie um arquivo .srt ou .vtt', 400);
    // o Zod conta caracteres UTF-16; o limite é em bytes
    if (Buffer.byteLength(body.content, 'utf8') > SUBTITLE_MAX_BYTES) throw new AppError('VALIDATION', 'A legenda passa de 2 MB', 400);
    return this.addSubtitleText(sourceId, { name: body.filename, ext, language: body.language, label: body.label, content: body.content, forced: isForcedName(body.filename) }, actor);
  }

  /**
   * Legenda já lida do arquivo (.srt/.vtt/.ass/.ssa), sem limite de tamanho aqui: quem chama já o aplicou.
   * .ass/.ssa passam pelo FFmpeg sem o estilo e o rótulo ganha "(sem estilo)".
   */
  async addSubtitleText(
    sourceId: number, input: { name: string; ext: 'srt' | 'vtt' | 'ass' | 'ssa'; language: string; label: string | null; content: string; forced?: boolean }, actor: Actor,
  ): Promise<SubtitleTrack> {
    const src = await this.source(sourceId);
    const styled = input.ext === 'ass' || input.ext === 'ssa';
    const { vtt, end } = styled ? toWebVtt(await assToWebVtt(input.content), 'vtt') : toWebVtt(input.content, input.ext as 'srt' | 'vtt');
    const label = styled ? `${cleanLabel(input.label) ?? ''} (sem estilo)`.trim() : input.label;
    const body = { filename: input.name, language: input.language, label };
    const name = randomUUID();
    const dir = `${src.playableId}/${UPLOADED_SUBS_DIR}`;
    const rel = `${dir}/${name}.vtt`;
    mkdirSync(this.abs(dir), { recursive: true });
    try {
      writeFileSync(this.abs(rel), vtt);
      writeFileSync(this.abs(`${dir}/${name}.m3u8`), subtitlePlaylist(`${name}.vtt`, Math.max(1, end)));
      return await this.db.$transaction(async (tx) => {
        await lockPlayable(tx, src.playableId);
        await this.source(sourceId, tx); // a troca da original ou o apagar podem ter vencido
        const at = now();
        const row = await tx.subtitleTrack.create({
          data: {
            sourceId, streamIndex: null, language: body.language, label: cleanLabel(body.label), forced: input.forced ? 1 : 0, format: 'webvtt', supported: 1,
            state: 'ready', vttPath: rel, createdAt: at, updatedAt: at,
          },
        });
        const after = this.toSubtitle(row, null);
        await recordActivity(tx, {
          actor, entity: 'subtitle_track', entityId: row.id, action: 'upload', before: null, after,
          summary: `Enviou a legenda ${after.label ?? after.language} (${body.filename})`,
        });
        return after;
      });
    } catch (err) {
      this.removeUploadedSubtitle(rel);
      throw err;
    }
  }

  /** Só a legenda enviada se apaga; a embutida no arquivo se desliga. */
  async deleteSubtitleTrack(id: number, actor: Actor): Promise<void> {
    const before = await this.db.subtitleTrack.findUnique({ where: { id } });
    if (!before) throw new AppError('NOT_FOUND', 'Legenda não encontrada', 404);
    if (before.streamIndex !== null) throw new AppError('CONFLICT', 'Só legenda enviada pode ser apagada', 409);
    const src = await this.source(before.sourceId);
    await this.db.$transaction(async (tx) => {
      await lockPlayable(tx, src.playableId);
      // relê pela condição: outro apagar, ou a troca da original, pode ter vencido, e os arquivos não são mais desta linha
      const { count } = await tx.subtitleTrack.deleteMany({ where: { id, streamIndex: null } });
      if (count === 0) throw new AppError('NOT_FOUND', 'Legenda não encontrada', 404);
      await recordActivity(tx, {
        actor, entity: 'subtitle_track', entityId: id, action: 'delete', before: this.toSubtitle(before, null), after: null,
        summary: `Apagou a legenda ${before.label ?? before.language}`,
      });
    });
    if (before.vttPath) this.removeUploadedSubtitle(before.vttPath);
  }

  /** Apaga o .vtt e o .m3u8; falha só vira aviso: a linha do banco já foi decidida. */
  private removeUploadedSubtitle(vttRel: string): void {
    for (const rel of [vttRel, vttRel.replace(/\.vtt$/, '.m3u8')]) {
      try {
        this.remove(rel);
      } catch (err) {
        this.opts.log?.error({ err, rel }, 'não consegui apagar o arquivo da legenda enviada');
      }
    }
  }

  // ───────────────────────────── leitura ─────────────────────────────

  /** Detalhe com os links assinados do pedido (`link`: a sessão de quem pediu). */
  async getPlayable(id: number, link: MediaLink): Promise<PlayableDetail> {
    const p = await this.db.playable.findUnique({ where: { id }, include: { title: { include: TITLE_INCLUDE } } });
    if (!p) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
    const sources = await this.db.source.findMany({ where: { playableId: id }, orderBy: { id: 'asc' } });
    const original = sources.find((s) => s.role === 'original');
    const inIds = { in: sources.map((s) => s.id) };
    const byTrack = [{ sourceId: 'asc' }, { streamIndex: 'asc' }] as const;
    const bySub = [{ sourceId: 'asc' }, ...SUB_ORDER] as const;
    const [ready, versions, audio, subs, jobs, ep] = await Promise.all([
      // mesma condição do master(): sem versão assistível a URL daria 404
      this.db.version.findMany({ where: { playableId: id, ...WATCHABLE_VERSION }, select: { sourceId: true } }),
      this.db.version.findMany({ where: { playableId: id } }),
      this.db.audioTrack.findMany({ where: { sourceId: inIds }, orderBy: [...byTrack] }),
      this.db.subtitleTrack.findMany({ where: { sourceId: inIds }, orderBy: [...bySub] }),
      this.jobsPage([{ where: { playableId: id, state: { in: ACTIVE } }, orderBy: [{ id: 'asc' }] }], 1000, 0),
      p.episodeId === null
        ? null
        : this.db.episode.findUnique({ where: { id: p.episodeId }, select: { number: true, name: true, season: { select: { number: true } } } }),
    ]);
    const playing = new Set(ready.map((r) => r.sourceId));
    return {
      playable: toPlayable(p),
      title: toTitle(p.title, original?.posterPath ? link.url(original.posterPath) : null),
      episode: ep ? { seasonNumber: ep.season.number, number: ep.number, name: ep.name } : null,
      sources: sources.map((s) => ({
        id: s.id, playableId: s.playableId, role: s.role as 'original' | 'custom', slot: s.slot as Exclude<Slot, 'original'> | null,
        size: Number(s.size), probe: s.probe ?? null, duration: s.duration, videoCodec: s.videoCodec,
        width: s.width, height: s.height, pixFmt: s.pixFmt, hdr: bool(s.hdr), createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
        masterUrl: playing.has(s.id) ? link.master(s) : null,
        thumbsUrl: s.thumbsVttPath ? link.url(s.thumbsVttPath) : null,
        previewUrl: s.previewPath ? link.url(s.previewPath) : null,
      })),
      versions: versions.sort((a, b) => (SLOT_ORDER[a.slot] ?? 4) - (SLOT_ORDER[b.slot] ?? 4)).map((v) => this.toVersion(v)),
      audioTracks: audio.map((a) => this.toAudio(a)),
      subtitleTracks: subs.map((s) => this.toSubtitle(s, link)),
      activeJobs: jobs.items,
    };
  }

  /** Master da fonte original (sem `sourceId`) ou de uma fonte custom, com as linhas por `url` (o link do token recebido). Nulo se não há versão assistível. */
  async master(playableId: number, sourceId: number | undefined, url: (rel: string) => string): Promise<string | null> {
    const src = await this.db.source.findFirst({ where: sourceId === undefined ? { playableId, role: 'original' } : { id: sourceId, playableId } });
    if (!src) return null;
    const versions = await this.db.version.findMany({ where: { sourceId: src.id, ...WATCHABLE_VERSION } });
    if (!versions.length) return null;
    const [audio, subs] = await Promise.all([
      this.db.audioTrack.findMany({
        where: { sourceId: src.id, enabled: 1, state: 'ready', renditionDir: { not: null } }, orderBy: { streamIndex: 'asc' },
      }),
      this.db.subtitleTrack.findMany({
        where: { sourceId: src.id, enabled: 1, state: 'ready', vttPath: { not: null } }, orderBy: [...SUB_ORDER],
      }),
    ]);
    return buildMaster(
      versions.map((v) => ({ width: v.width, height: v.height, codec: v.codec, bitrate: v.bitrate, peak_bitrate: v.peakBitrate, hls_dir: v.hlsDir! })),
      audio.map((a) => ({ language: a.language, label: a.label, is_default: a.isDefault, is_original: a.isOriginal, rendition_dir: a.renditionDir! })),
      subs.map((s) => ({ language: s.language, label: s.label, forced: s.forced, is_default: s.isDefault, vtt_path: s.vttPath! })),
      url,
    );
  }

  listJobs(q: { page: number; pageSize: number; state?: JobState; kind?: JobKind; playableId?: number }) {
    const base: Prisma.JobWhereInput = { state: q.state, kind: q.kind, playableId: q.playableId };
    const inQueue: Prisma.JobOrderByWithRelationInput[] = [{ priority: 'desc' }, { id: 'asc' }];
    // rodando, depois a fila na ordem em que vai rodar, depois o histórico mais recente
    return this.jobsPage([
      { where: { AND: [base, { state: 'running' }] }, orderBy: inQueue },
      { where: { AND: [base, { state: 'queued' }] }, orderBy: inQueue },
      { where: { AND: [base, { state: { notIn: ACTIVE } }] }, orderBy: [{ id: 'desc' }] },
    ], q.pageSize, (q.page - 1) * q.pageSize);
  }

  async cancelJob(id: number, actor: Actor): Promise<Job> {
    const before = await this.queue.get(id);
    const job = await this.toLabeledJob(await this.queue.cancel(id));
    await recordActivity(this.db, {
      actor, entity: 'job', entityId: id, action: 'cancel', before: { state: before?.state }, after: { state: job.state },
      summary: `Cancelou ${job.label}`,
    });
    return job;
  }

  async retryJob(id: number, actor: Actor): Promise<Job> {
    const before = await this.queue.get(id);
    if (before) await this.assertJobStillValid(before);
    if (before?.kind === 'video' && before.target_id) {
      const v = await this.db.version.findUnique({ where: { id: before.target_id }, select: { origin: true } });
      // o job antigo de uma posição gerada não pode passar por cima do arquivo próprio enviado depois
      if (v?.origin === 'custom' && (before.payload as VideoPayload).origin !== 'custom')
        throw new AppError('CONFLICT', 'Esta posição agora usa um arquivo próprio', 409);
    }
    // a fila serializa o "tentar de novo" e não aceita transação de fora: a atividade vai logo depois
    const job = await this.toLabeledJob(await this.queue.retry(id));
    await recordActivity(this.db, {
      actor, entity: 'job', entityId: id, action: 'retry', before: { state: before?.state }, after: { state: job.state },
      summary: `Tentou de novo ${job.label}`,
    });
    return job;
  }

  // ───────────────────────────── executores ─────────────────────────────

  private probeHandler(): JobHandler {
    return {
      run: async (job, ctx) => {
        const src = await this.source(job.target_id!);
        const json = await ffprobeJson(this.input(src), [], ctx.signal);
        const parsed = parseProbe(json);
        if (!isVideoContainer(parsed.container)) throw new Error(`Formato de arquivo não aceito: ${parsed.container || 'desconhecido'}`);
        if (!parsed.video) throw new Error('O arquivo não tem faixa de vídeo');
        await applyProbe(this.db, src.id, json, parsed);
        const encoder = await this.encoderOrDetect();
        // cancelado durante a detecção do codificador (ex.: título apagado): não enfileira os derivados
        if (ctx.signal.aborted) throw new CanceledError();
        await this.prepareSource(src.playableId, src.id, parsed, encoder, (job.payload as ProbePayload | null)?.reactivate ?? []);
      },
      settle: async (job, outcome, error) => {
        if (outcome === 'done' || job.target_id === null) return;
        const sourceId = job.target_id;
        const playableId = (await this.db.source.findUnique({ where: { id: sourceId }, select: { playableId: true } }))?.playableId;
        if (playableId === undefined) return;
        await this.db.$transaction(async (tx) => {
          await lockPlayable(tx, playableId);
          const src = await tx.source.findUnique({ where: { id: sourceId } });
          if (!src) return;
          // sem análise não há o que regerar: as posições da troca da original não podem ficar `queued`
          for (const s of (job.payload as ProbePayload | null)?.reactivate ?? []) {
            const rv = await tx.version.findUnique({ where: { playableId_slot: { playableId, slot: s } } });
            if (rv && rv.origin !== 'custom' && rv.state === 'queued' && rv.sourceId === src.id) await this.setVersionOff(tx, rv.id);
          }
          await tx.version.updateMany({
            where: { playableId, slot: src.role === 'original' ? 'original' : src.slot! },
            data: { state: 'failed', error: outcome === 'canceled' ? 'Cancelado' : `Falha ao analisar o arquivo: ${error ?? ''}`.trim(), updatedAt: now() },
          });
        });
      },
    };
  }

  /** Depois do probe: vídeo da versão da fonte, cada faixa, legendas suportadas, miniaturas e prévia (§7.1). */
  private async prepareSource(playableId: number, sourceId: number, parsed: ParsedProbe, encoder: Encoder, reactivate: Slot[]): Promise<void> {
    const video = parsed.video!;
    const encodeResource = encoder === 'cpu' ? 'cpu' : 'gpu';
    const base = { playableId, priority: PRIORITY.original };
    const jobs = await this.db.$transaction(async (tx) => {
      // trava o playable e relê a fonte: a troca da original ou o apagar podem ter vencido durante o probe
      await lockPlayable(tx, playableId);
      const src = await this.source(sourceId, tx);
      const out: JobRow[] = [];
      const add = async (input: Omit<EnqueueInput, 'playableId'> & { playableId?: number }) =>
        out.push(await this.queue.enqueue({ ...base, ...input }, tx));
      const slot: Slot = src.role === 'original' ? 'original' : (src.slot as Slot);
      const copy = slot === 'original' && isCopyable(video);
      const origin: VersionOrigin = src.role === 'custom' ? 'custom' : copy ? 'passthrough' : 'generated';
      const v = await this.version(playableId, slot, tx);
      const payload: VideoPayload = { slot, sourceId: src.id, origin };
      await this.setVersionQueued(tx, v.id, payload);
      await add({ kind: 'video', resource: copy ? 'io' : encodeResource, targetType: 'version', targetId: v.id, payload });
      for (const a of await tx.audioTrack.findMany({ where: { sourceId: src.id }, select: { id: true }, orderBy: { id: 'asc' } }))
        await add({ kind: 'audio', resource: 'cpu', targetType: 'audio_track', targetId: a.id });
      for (const s of await tx.subtitleTrack.findMany({ where: { sourceId: src.id, supported: 1, streamIndex: { not: null } }, select: { id: true }, orderBy: { id: 'asc' } }))
        await add({ kind: 'subtitle', resource: 'cpu', targetType: 'subtitle_track', targetId: s.id });
      await add({ kind: 'thumbnails', resource: 'cpu', targetType: 'source', targetId: src.id });
      await add({ kind: 'preview', resource: encodeResource, targetType: 'source', targetId: src.id });
      if (src.role !== 'original') return out;
      const allowed = generatableSlots(video.width, video.height);
      for (const s of reactivate) {
        if (s === 'original') continue;
        const rv = await this.version(playableId, s, tx);
        if (rv.origin === 'custom') continue;
        // a fonte nova não comporta a posição: sem job ela ficaria `queued` para sempre
        if (!allowed.includes(s)) {
          await this.setVersionOff(tx, rv.id);
          continue;
        }
        const p: VideoPayload = { slot: s, sourceId: src.id, origin: 'generated' };
        await this.setVersionQueued(tx, rv.id, p);
        await add({ priority: PRIORITY.manual, kind: 'video', resource: encodeResource, targetType: 'version', targetId: rv.id, payload: p });
      }
      return out;
    });
    this.queue.enqueued(jobs);
  }

  private videoHandler(): JobHandler {
    return {
      started: async (job) => {
        await this.db.version.updateMany({ where: ownVersion(job), data: { state: 'processing', updatedAt: now() } });
      },
      run: async (job, ctx) => {
        const { slot, sourceId, origin } = job.payload as VideoPayload;
        if (!(await this.db.version.findFirst({ where: ownVersion(job), select: { id: true } })))
          throw new Error(origin === 'custom' ? 'O arquivo próprio desta posição foi removido' : 'Esta posição agora usa um arquivo próprio');
        const src = await this.source(sourceId);
        const video = this.videoInfo(src);
        const original = await this.db.source.findFirst({ where: { playableId: src.playableId, role: 'original' } });
        // geradas a partir de original copiada seguem os quadros-chave da fonte; o resto, GOP fixo de 2 s (§7.2)
        const keyframes = slot !== 'original' && src.role === 'original' && original?.probe && isCopyable(this.videoInfo(original))
          ? 'source' : 'gop2';
        const rel = `${src.playableId}/${src.id}/video/${slot}`;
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
        await this.db.version.updateMany({
          where: ownVersion(job),
          data: {
            codec: avc1(init?.profile, init?.level), width: init?.width ?? plan.width, height: init?.height ?? plan.height,
            bitrate: average, peakBitrate: peak, hlsDir: rel, updatedAt: now(),
          },
        });
      },
      settle: async (job, outcome, error) => {
        const v = await this.db.version.findFirst({ where: ownVersion(job) });
        if (!v) return; // apagada, ou virou de outro tipo: o fim deste job não é dela
        const rel = `${v.playableId}/${(job.payload as VideoPayload).sourceId}/video/${v.slot}`;
        if (outcome === 'done') {
          await this.db.version.updateMany({ where: ownVersion(job), data: { state: 'ready', error: null, updatedAt: now() } });
        } else if (outcome === 'canceled' && v.slot !== 'original' && v.origin === 'generated') {
          await this.setVersionOff(this.db, v.id);
          this.remove(rel);
        } else {
          await this.db.version.updateMany({
            where: ownVersion(job), data: { state: 'failed', error: outcome === 'canceled' ? 'Cancelado' : error, updatedAt: now() },
          });
          // a saída parcial é só deste job; se a linha ainda aponta para a pasta (versão refeita), ela fica
          if (v.hlsDir !== rel) this.removeOld(rel, '');
        }
      },
      requeued: async (job) => {
        // condicional: um arquivo próprio enviado entre a checagem do retryJob e aqui não pode virar posição gerada
        if (job.target_id) await this.setVersionQueued(this.db, ownVersion(job), job.payload as VideoPayload);
      },
    };
  }

  private audioHandler(): JobHandler {
    const partial = async (id: number) => {
      const t = await this.db.audioTrack.findUnique({ where: { id }, include: { source: { select: { playableId: true } } } });
      const rel = t && `${t.source.playableId}/${t.sourceId}/audio/${t.id}`;
      return rel && t.renditionDir !== rel ? [rel] : [];
    };
    return this.trackHandler('audio', partial, async (job, ctx) => {
      const t = await this.db.audioTrack.findUnique({ where: { id: job.target_id! } });
      if (!t) throw new Error('A faixa foi removida');
      const src = await this.source(t.sourceId);
      const info = parseProbe(src.probe).audio.find((a) => a.streamIndex === t.streamIndex);
      const rel = `${src.playableId}/${src.id}/audio/${t.id}`;
      const outDir = this.fresh(rel);
      const plan = planAudio({ input: this.input(src), outDir, streamIndex: t.streamIndex, codec: info?.codec ?? t.codec,
        profile: info?.profile ?? null, channels: t.channels });
      await runFfmpeg(plan.args, this.runOpts(ctx, src.duration));
      await this.db.audioTrack.updateMany({ where: { id: t.id }, data: { renditionDir: rel, updatedAt: now() } });
    });
  }

  private subtitleHandler(): JobHandler {
    // só a extraída passa pela fila; a enviada mora em legendas/ e não é tocada aqui
    const partial = async (id: number) => {
      const t = await this.db.subtitleTrack.findUnique({ where: { id }, include: { source: { select: { playableId: true } } } });
      const rel = t && t.streamIndex !== null && `${t.source.playableId}/${t.sourceId}/subs/${t.id}.vtt`;
      return rel && t.vttPath !== rel ? [rel, rel.replace(/\.vtt$/, '.m3u8')] : [];
    };
    return this.trackHandler('subtitle', partial, async (job, ctx) => {
      const t = await this.db.subtitleTrack.findUnique({ where: { id: job.target_id! } });
      if (!t) throw new Error('A legenda foi removida');
      if (t.streamIndex === null) throw new Error('A legenda enviada não passa pela extração');
      const src = await this.source(t.sourceId);
      const dir = `${src.playableId}/${src.id}/subs`;
      mkdirSync(this.abs(dir), { recursive: true });
      const rel = `${dir}/${t.id}.vtt`;
      await runFfmpeg(planSubtitle(this.input(src), t.streamIndex, this.abs(rel)), this.runOpts(ctx, src.duration));
      writeFileSync(this.abs(`${dir}/${t.id}.m3u8`), subtitlePlaylist(`${t.id}.vtt`, src.duration ?? 1));
      await this.db.subtitleTrack.updateMany({ where: { id: t.id }, data: { vttPath: rel, updatedAt: now() } });
    });
  }

  /** `partial`: a saída parcial do job que falhou ou foi cancelada, vazia se a linha da faixa ainda aponta para ela. */
  private trackHandler(kind: 'audio' | 'subtitle', partial: (id: number) => Promise<string[]>, run: JobHandler['run']): JobHandler {
    const set = async (id: number | null, state: string) => {
      const args = { where: { id: id! }, data: { state, updatedAt: now() } };
      await (kind === 'audio' ? this.db.audioTrack.updateMany(args) : this.db.subtitleTrack.updateMany(args));
    };
    return {
      run,
      started: (job) => set(job.target_id, 'processing'),
      settle: async (job, outcome) => {
        await set(job.target_id, outcome === 'done' ? 'ready' : 'failed');
        if (outcome !== 'done' && job.target_id !== null) for (const rel of await partial(job.target_id)) this.removeOld(rel, '');
      },
      requeued: (job) => set(job.target_id, 'queued'),
    };
  }

  private thumbnailsHandler(): JobHandler {
    return {
      run: async (job, ctx) => {
        const stamp = Date.now(); // nome novo a cada execução: o navegador e a Cloudflare não servem a versão antiga
        const src = await this.source(job.target_id!);
        const video = this.videoInfo(src);
        const duration = src.duration ?? 1;
        const rel = `${src.playableId}/${src.id}/thumbs-${stamp}`;
        const poster = `${src.playableId}/${src.id}/poster-${stamp}.jpg`;
        await this.discardOnError([rel, poster], async () => {
          const dir = this.fresh(rel);
          await runFfmpeg(planThumbs(this.input(src), dir, video), { signal: ctx.signal, onSpawn: ctx.setPid });
          writeFileSync(path.join(dir, 'thumbs.vtt'), thumbsVtt(duration, video));
          await runFfmpeg(planPoster(this.input(src), this.abs(poster), video, duration), { signal: ctx.signal, onSpawn: ctx.setPid });
          await this.db.source.updateMany({ where: { id: src.id }, data: { thumbsVttPath: `${rel}/thumbs.vtt`, posterPath: poster, updatedAt: now() } });
        });
        if (src.thumbsVttPath) this.removeOld(path.posix.dirname(src.thumbsVttPath), rel);
        if (src.posterPath) this.removeOld(src.posterPath, poster);
      },
    };
  }

  private previewHandler(): JobHandler {
    return {
      run: async (job, ctx) => {
        const stamp = Date.now();
        const src = await this.source(job.target_id!);
        const rel = `${src.playableId}/${src.id}/preview-${stamp}.mp4`;
        mkdirSync(path.dirname(this.abs(rel)), { recursive: true });
        const encoder = await this.encoderOrDetect();
        const duration = src.duration ?? 1;
        await this.discardOnError([rel], async () => {
          await runFfmpeg(planPreview(this.input(src), this.abs(rel), this.videoInfo(src), duration, encoder),
            this.runOpts(ctx, duration >= 16 ? 12 : Math.min(duration, 12)));
          await this.db.source.updateMany({ where: { id: src.id }, data: { previewPath: rel, updatedAt: now() } });
        });
        if (src.previewPath) this.removeOld(src.previewPath, rel);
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

  private async source(id: number, db: Tx = this.db): Promise<SourceRow> {
    const s = await db.source.findUnique({ where: { id } });
    if (!s) throw new AppError('NOT_FOUND', 'Fonte não encontrada', 404);
    return s;
  }

  private async version(playableId: number, slot: Slot, db: Tx = this.db): Promise<VersionRow> {
    const v = await db.version.findUnique({ where: { playableId_slot: { playableId, slot } } });
    if (!v) throw new AppError('NOT_FOUND', 'Versão não encontrada', 404);
    return v;
  }

  private videoInfo(src: SourceRow): VideoInfo {
    const v = src.probe ? parseProbe(src.probe).video : null;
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

  /** Render que falha ou é cancelado não deixa os caminhos com carimbo que criou; o erro segue para a fila. */
  private async discardOnError(rels: string[], render: () => Promise<void>): Promise<void> {
    try {
      await render();
    } catch (err) {
      for (const rel of rels) this.removeOld(rel, '');
      throw err;
    }
  }

  /** Apaga a mídia do render anterior; falhar aqui não derruba o job (sobra lixo, não dado perdido). */
  private removeOld(old: string, current: string): void {
    if (old === current) return;
    try {
      this.remove(old);
    } catch (err) {
      this.opts.log?.error({ err, old }, 'não consegui apagar a mídia anterior');
    }
  }

  /** Playable, alvo e fonte do job precisam existir: refazer um trabalho órfão estouraria um gatilho do banco (500). */
  private async assertJobStillValid(job: JobRow): Promise<void> {
    const select = { id: true } as const;
    const find: Record<JobTargetType, (id: number) => Promise<unknown>> = {
      source: (id) => this.db.source.findUnique({ where: { id }, select }),
      version: (id) => this.db.version.findUnique({ where: { id }, select }),
      audio_track: (id) => this.db.audioTrack.findUnique({ where: { id }, select }),
      subtitle_track: (id) => this.db.subtitleTrack.findUnique({ where: { id }, select }),
    };
    if (job.playable_id === null || (job.target_type && (job.target_id === null || !(await find[job.target_type](job.target_id))))
      || (job.kind === 'video' && !(await find.source((job.payload as VideoPayload).sourceId))))
      throw new AppError('CONFLICT', 'Este trabalho não vale mais', 409);
  }

  private async activeJobFor(tx: Tx, versionId: number): Promise<boolean> {
    return Boolean(await tx.job.findFirst({ where: { targetType: 'version', targetId: versionId, state: { in: ACTIVE } }, select: { id: true } }));
  }

  private async setVersionQueued(db: Tx, which: number | Prisma.VersionWhereInput, p: VideoPayload): Promise<void> {
    await db.version.updateMany({ where: typeof which === 'number' ? { id: which } : which, data: { state: 'queued', origin: p.origin, sourceId: p.sourceId, error: null, updatedAt: now() } });
  }

  private async setVersionOff(db: Tx, id: number): Promise<void> {
    await db.version.updateMany({
      where: { id },
      data: {
        state: 'off', origin: null, sourceId: null, hlsDir: null, codec: null, width: null, height: null, bitrate: null,
        peakBitrate: null, error: null, updatedAt: now(),
      },
    });
  }

  /**
   * Página de jobs com rótulo, juntando os segmentos em ordem (cada um com sua ordenação): o Prisma não ordena por
   * CASE, então "rodando, fila, histórico" vira três consultas emendadas.
   */
  private jobsPage(segments: JobSegment[], limit: number, offset: number): Promise<{ items: Job[]; total: number }> {
    // numa transação: no MariaDB as consultas veem a mesma foto (um job que passa de queued a running no meio não some)
    return this.db.$transaction((tx) => this.jobsPageIn(tx, segments, limit, offset));
  }

  private async jobsPageIn(db: Tx, segments: JobSegment[], limit: number, offset: number): Promise<{ items: Job[]; total: number }> {
    const counts = await Promise.all(segments.map((s) => db.job.count({ where: s.where })));
    const rows: Prisma.JobGetPayload<{ include: typeof LABEL_INCLUDE }>[] = [];
    let skip = offset;
    let take = limit;
    for (const [i, s] of segments.entries()) {
      if (take <= 0) break;
      if (skip >= counts[i]!) {
        skip -= counts[i]!;
        continue;
      }
      const part = await db.job.findMany({ where: s.where, orderBy: s.orderBy, skip, take, include: LABEL_INCLUDE });
      rows.push(...part);
      take -= part.length;
      skip = 0;
    }
    const targets = (type: JobTargetType) => ({ in: rows.filter((r) => r.targetType === type && r.targetId !== null).map((r) => r.targetId!) });
    const [vs, as, ss] = await Promise.all([
      db.version.findMany({ where: { id: targets('version') }, select: { id: true, slot: true } }),
      db.audioTrack.findMany({ where: { id: targets('audio_track') }, select: { id: true, language: true } }),
      db.subtitleTrack.findMany({ where: { id: targets('subtitle_track') }, select: { id: true, language: true } }),
    ]);
    const pick = <T extends { id: number }>(list: T[], type: JobTargetType, r: { targetType: string | null; targetId: number | null }) =>
      r.targetType === type ? list.find((x) => x.id === r.targetId) : undefined;
    const items = rows.map((r) => this.toJob(toRow(r), jobLabel({
      kind: r.kind as JobKind, titleName: r.playable?.title.name ?? null,
      seasonNo: r.playable?.episode?.season.number ?? null, episodeNo: r.playable?.episode?.number ?? null,
      vSlot: pick(vs, 'version', r)?.slot ?? null, aLang: pick(as, 'audio_track', r)?.language ?? null,
      sLang: pick(ss, 'subtitle_track', r)?.language ?? null,
    })));
    return { items, total: counts.reduce((a, b) => a + b, 0) };
  }

  private async toLabeledJob(j: JobRow): Promise<Job> {
    const label = (await this.jobsPage([{ where: { id: j.id }, orderBy: [{ id: 'asc' }] }], 1, 0)).items[0]?.label;
    return this.toJob(j, label ?? `job ${j.id}`);
  }

  private toJob(j: JobRow, label: string): Job {
    return {
      id: j.id, kind: j.kind, resource: j.resource, state: j.state, progress: j.progress, fps: j.fps,
      etaSeconds: j.eta_seconds, payload: j.payload ?? null, error: j.error,
      pid: j.pid, attempts: j.attempts, startedAt: j.started_at, finishedAt: j.finished_at, targetType: j.target_type,
      targetId: j.target_id, playableId: j.playable_id, label, createdAt: j.created_at, updatedAt: j.updated_at,
    };
  }

  private toVersion(v: VersionRow): Version {
    return {
      id: v.id, playableId: v.playableId, slot: v.slot as Slot, state: v.state as Version['state'], origin: v.origin as VersionOrigin | null,
      sourceId: v.sourceId, codec: v.codec, width: v.width, height: v.height, bitrate: v.bitrate, error: v.error,
      createdAt: v.createdAt.toISOString(), updatedAt: v.updatedAt.toISOString(),
    };
  }

  private toAudio(a: AudioRow): AudioTrack {
    return {
      id: a.id, sourceId: a.sourceId, streamIndex: a.streamIndex, language: a.language, label: a.label, codec: a.codec,
      channels: a.channels, isOriginal: bool(a.isOriginal), enabled: bool(a.enabled), isDefault: bool(a.isDefault),
      state: a.state as AudioTrack['state'], createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
    };
  }

  /** `link` nulo nas respostas de escrita e na atividade: link assinado ali poria o token no histórico */
  private toSubtitle(s: SubtitleRow, link: MediaLink | null): SubtitleTrack {
    return {
      id: s.id, sourceId: s.sourceId, streamIndex: s.streamIndex, language: s.language, label: s.label, format: s.format,
      forced: bool(s.forced), enabled: bool(s.enabled), isDefault: bool(s.isDefault), supported: bool(s.supported),
      vttUrl: s.vttPath && link ? link.url(s.vttPath) : null, state: s.state as SubtitleTrack['state'],
      createdAt: s.createdAt.toISOString(), updatedAt: s.updatedAt.toISOString(),
    };
  }
}

/** Só os campos informados, com booleano como 0/1 e `updatedAt`; nulo se nada foi informado. */
function fields<T extends Record<string, boolean | string | null | undefined>>(f: T) {
  const entries = Object.entries(f).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? +v : v]);
  return entries.length ? { ...Object.fromEntries(entries), updatedAt: now() } : null;
}

/** "Jogos Vorazes — 720p", "Série T1E3 — áudio por". */
function jobLabel(r: JobLabelInfo): string {
  const who = r.titleName
    ? r.episodeNo !== null ? `${r.titleName} T${r.seasonNo ?? '?'}E${r.episodeNo}` : r.titleName
    : 'Item removido';
  const what = r.kind === 'video' && r.vSlot ? (r.vSlot === 'original' ? 'versão original' : r.vSlot)
    : r.kind === 'audio' && r.aLang ? `áudio ${r.aLang}`
      : r.kind === 'subtitle' && r.sLang ? `legenda ${r.sLang}`
        : KIND_LABEL[r.kind];
  return `${who} — ${what}`;
}

export const createMedia = (opts: MediaOptions) => new MediaService(opts);
