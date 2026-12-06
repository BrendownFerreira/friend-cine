import { availableParallelism } from 'node:os';
import type { JobKind, JobResource, JobState, JobTargetType } from '@friend-cine/shared';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import { CanceledError, FfmpegError, isMediaProcess, killTree, type Progress } from '../media/ffmpeg.js';

export interface JobRow {
  id: number;
  kind: JobKind;
  resource: JobResource;
  state: JobState;
  progress: number;
  fps: number | null;
  eta_seconds: number | null;
  payload: string | null;
  error: string | null;
  pid: number | null;
  attempts: number;
  started_at: string | null;
  finished_at: string | null;
  target_type: JobTargetType | null;
  target_id: number | null;
  playable_id: number | null;
  priority: number;
  created_at: string;
  updated_at: string;
}

export interface RunContext {
  signal: AbortSignal;
  /** grava o PID (para encerrar no próximo início se o servidor cair) */
  setPid(pid: number): void;
  progress(p: Progress): void;
}

export type Outcome = 'done' | 'failed' | 'canceled';

export interface JobHandler {
  run(job: JobRow, ctx: RunContext): Promise<void>;
  /** estado do domínio quando o job começa a rodar (ex.: versão → processing) */
  started?(job: JobRow): void;
  /** estado do domínio no fim (ex.: versão → ready/failed/off) */
  settle?(job: JobRow, outcome: Outcome, error: string | null): void;
  /** estado do domínio ao voltar para a fila por "tentar de novo" */
  requeued?(job: JobRow): void;
}

export interface EnqueueInput {
  kind: JobKind;
  resource: JobResource;
  targetType: JobTargetType | null;
  targetId: number | null;
  playableId: number | null;
  payload?: unknown;
  priority?: number;
}

export type JobEvent =
  | { event: 'jobs:changed'; payload: JobLink }
  | { event: 'jobs:progress'; payload: JobLink & { state: JobState; progress: number; fps: number | null; etaSeconds: number | null } };
interface JobLink {
  jobId: number;
  playableId: number | null;
  targetType: JobTargetType | null;
  targetId: number | null;
}

export interface QueueOptions {
  db: Db;
  handlers: Partial<Record<JobKind, JobHandler>>;
  limits?: Partial<Record<JobResource, number>>;
  emit?: (e: JobEvent) => void;
  /** limpa a mensagem de erro antes de gravar (ex.: tira caminhos de disco) */
  redact?: (message: string) => string;
  log?: { error(obj: unknown, msg: string): void };
}

/** Prioridade da versão original e das faixas sobre as posições ativadas à mão (§7.7). */
export const PRIORITY = { original: 10, manual: 0 } as const;

const PROGRESS_WRITE_MS = 1000;
const now = () => new Date().toISOString();

export const defaultLimits = (): Record<JobResource, number> => ({
  gpu: 1,
  cpu: Math.max(2, Math.floor(availableParallelism() / 4)),
  io: 1,
});

interface Running {
  controller: AbortController;
  done: Promise<void>;
  pid: number | null;
  resource: JobResource;
}

/** Fila persistente na tabela `jobs`, escalonada por recurso. */
export class JobQueue {
  private readonly db: Db;
  private readonly limits: Record<JobResource, number>;
  private readonly running = new Map<number, Running>();
  private started = false;
  private closing = false;
  private readonly onExit = () => {
    for (const r of this.running.values()) if (r.pid) killTree(r.pid);
  };
  /**
   * Ctrl+C/SIGTERM também chegam ao FFmpeg (mesmo console ou mesmo grupo do serviço) e ele sai antes do onClose:
   * marcar o encerramento já no sinal faz esses jobs voltarem para a fila em vez de ficarem como falha.
   */
  private readonly onSignal = (signal: NodeJS.Signals) => {
    this.closing = true;
    // ninguém mais trata o sinal: mantém o comportamento padrão de sair (o 'exit' mata os filhos)
    if (process.listenerCount(signal) === 1) process.exit(130);
  };

  constructor(private readonly opts: QueueOptions) {
    this.db = opts.db;
    this.limits = { ...defaultLimits(), ...opts.limits };
  }

  get(id: number): JobRow | undefined {
    return this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
  }

  enqueue(input: EnqueueInput): JobRow {
    const t = now();
    const { lastInsertRowid } = this.db.prepare(
      `INSERT INTO jobs (kind, resource, state, payload, target_type, target_id, playable_id, priority, created_at, updated_at)
       VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(input.kind, input.resource, input.payload === undefined ? null : JSON.stringify(input.payload),
      input.targetType, input.targetId, input.playableId, input.priority ?? PRIORITY.manual, t, t);
    const job = this.get(Number(lastInsertRowid))!;
    this.changed(job);
    queueMicrotask(() => this.pump());
    return job;
  }

  /**
   * Ao iniciar: o que estava rodando quando o servidor caiu volta para a fila, e o PID gravado é encerrado se ainda
   * for um ffmpeg/ffprobe (substitui a varredura de FFmpeg órfão do app antigo).
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    const stale = this.db.prepare("SELECT * FROM jobs WHERE state = 'running'").all() as JobRow[];
    for (const job of stale) {
      if (job.pid && isMediaProcess(job.pid)) killTree(job.pid);
      this.db.prepare("UPDATE jobs SET state = 'queued', pid = NULL, updated_at = ? WHERE id = ?").run(now(), job.id);
      this.handler(job)?.requeued?.(job);
    }
    process.once('exit', this.onExit);
    for (const s of ['SIGINT', 'SIGTERM'] as const) process.prependListener(s, this.onSignal);
    this.pump();
  }

  /** Mata a árvore de cada processo e espera. Os jobs voltam para `queued` e continuam no próximo início. */
  async close(): Promise<void> {
    this.closing = true;
    process.off('exit', this.onExit);
    for (const s of ['SIGINT', 'SIGTERM'] as const) process.off(s, this.onSignal);
    const all = [...this.running.values()];
    for (const r of all) r.controller.abort();
    await Promise.all(all.map((r) => r.done));
  }

  async cancel(id: number): Promise<JobRow> {
    const job = this.get(id);
    if (!job) throw new AppError('NOT_FOUND', 'Job não encontrado', 404);
    if (job.state === 'queued') {
      this.finish(job, 'canceled', null);
    } else if (job.state === 'running') {
      const r = this.running.get(id);
      r?.controller.abort();
      await r?.done;
    } else {
      throw new AppError('CONFLICT', 'O job já terminou', 409);
    }
    return this.get(id)!;
  }

  /** Cancela todos os jobs ativos que casam com o filtro SQL e só volta quando os processos terminaram. */
  async cancelWhere(where: string, ...params: unknown[]): Promise<void> {
    const ids = this.db
      .prepare(`SELECT id FROM jobs WHERE state IN ('queued','running') AND (${where})`)
      .all(...params)
      .map((r) => (r as { id: number }).id);
    await Promise.all(ids.map((id) => this.cancel(id).catch(() => undefined)));
  }

  retry(id: number): JobRow {
    const job = this.get(id);
    if (!job) throw new AppError('NOT_FOUND', 'Job não encontrado', 404);
    if (job.state !== 'failed' && job.state !== 'canceled')
      throw new AppError('CONFLICT', 'Só dá para tentar de novo um job que falhou ou foi cancelado', 409);
    if (job.target_type && this.db.prepare(
      "SELECT 1 FROM jobs WHERE target_type = ? AND target_id = ? AND id != ? AND state IN ('queued','running')",
    ).get(job.target_type, job.target_id, id))
      throw new AppError('CONFLICT', 'Já existe outro job ativo para o mesmo item', 409);
    this.db.prepare(
      `UPDATE jobs SET state = 'queued', progress = 0, fps = NULL, eta_seconds = NULL, error = NULL, pid = NULL,
       started_at = NULL, finished_at = NULL, updated_at = ? WHERE id = ?`,
    ).run(now(), id);
    const fresh = this.get(id)!;
    this.handler(fresh)?.requeued?.(fresh);
    this.changed(fresh);
    queueMicrotask(() => this.pump());
    return fresh;
  }

  /** Espera os jobs que estão rodando agora (testes e encerramento). */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running.values()].map((r) => r.done));
  }

  private handler(job: JobRow): JobHandler | undefined {
    return this.opts.handlers[job.kind];
  }

  private pump(): void {
    if (!this.started || this.closing) return;
    for (const resource of ['gpu', 'cpu', 'io'] as const) {
      while ([...this.running.values()].filter((r) => r.resource === resource).length < this.limits[resource]) {
        const job = this.db.prepare(
          "SELECT * FROM jobs WHERE state = 'queued' AND resource = ? ORDER BY priority DESC, id ASC LIMIT 1",
        ).get(resource) as JobRow | undefined;
        if (!job) break;
        this.execute(job);
      }
    }
  }

  private execute(queued: JobRow): void {
    const t = now();
    this.db.prepare(
      `UPDATE jobs SET state = 'running', attempts = attempts + 1, started_at = ?, finished_at = NULL, progress = 0,
       error = NULL, pid = NULL, updated_at = ? WHERE id = ?`,
    ).run(t, t, queued.id);
    const job = this.get(queued.id)!;
    const controller = new AbortController();
    const entry: Running = { controller, done: Promise.resolve(), pid: null, resource: job.resource };
    this.running.set(job.id, entry);
    this.changed(job);
    let lastWrite = 0;
    const ctx: RunContext = {
      signal: controller.signal,
      setPid: (pid) => {
        entry.pid = pid;
        this.db.prepare('UPDATE jobs SET pid = ?, updated_at = ? WHERE id = ?').run(pid, now(), job.id);
      },
      progress: (p) => {
        const progress = p.progress ?? 0;
        const at = Date.now();
        if (at - lastWrite >= PROGRESS_WRITE_MS || progress === 1) {
          lastWrite = at;
          this.db.prepare('UPDATE jobs SET progress = ?, fps = ?, eta_seconds = ?, updated_at = ? WHERE id = ?')
            .run(progress, p.fps, p.etaSeconds, now(), job.id);
          this.opts.emit?.({ event: 'jobs:progress', payload: { ...link(job), state: 'running', progress, fps: p.fps, etaSeconds: p.etaSeconds } });
        }
      },
    };
    entry.done = (async () => {
      const h = this.handler(job);
      try {
        if (!h) throw new Error(`Sem executor para jobs do tipo ${job.kind}`);
        h.started?.(job);
        await h.run(job, ctx);
        if (controller.signal.aborted) throw new CanceledError();
        this.finish(job, 'done', null);
      } catch (err) {
        if (this.closing) {
          this.db.prepare("UPDATE jobs SET state = 'queued', pid = NULL, updated_at = ? WHERE id = ?").run(now(), job.id);
          h?.requeued?.(job);
        } else if (controller.signal.aborted || err instanceof CanceledError) {
          this.finish(job, 'canceled', null);
        } else {
          const message = describe(err);
          this.finish(job, 'failed', this.opts.redact ? this.opts.redact(message) : message);
        }
      } finally {
        this.running.delete(job.id);
        this.pump();
      }
    })();
  }

  private finish(job: JobRow, outcome: Outcome, error: string | null): void {
    this.db.prepare(
      `UPDATE jobs SET state = ?, error = ?, pid = NULL, finished_at = ?, updated_at = ?,
       progress = CASE WHEN ? = 'done' THEN 1 ELSE progress END WHERE id = ?`,
    ).run(outcome, error, now(), now(), outcome, job.id);
    try {
      this.handler(job)?.settle?.(job, outcome, error);
    } catch (err) {
      this.opts.log?.error({ err, jobId: job.id }, 'falha ao atualizar o estado depois do job');
    }
    this.changed(this.get(job.id)!);
  }

  private changed(job: JobRow): void {
    this.opts.emit?.({ event: 'jobs:changed', payload: link(job) });
    this.opts.emit?.({
      event: 'jobs:progress',
      payload: { ...link(job), state: job.state, progress: job.progress, fps: job.fps, etaSeconds: job.eta_seconds },
    });
  }
}

const link = (job: JobRow): JobLink => ({
  jobId: job.id, playableId: job.playable_id, targetType: job.target_type, targetId: job.target_id,
});

/** Mensagem curta + fim do stderr do FFmpeg (o que a interface mostra em `jobs.error`). */
function describe(err: unknown): string {
  if (err instanceof FfmpegError) return [err.message, err.stderrTail].filter(Boolean).join('\n');
  return err instanceof Error ? err.message : String(err);
}
