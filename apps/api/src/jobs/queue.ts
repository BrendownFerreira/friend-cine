import { availableParallelism } from 'node:os';
import type { JobKind, JobResource, JobState, JobTargetType } from '@friend-cine/shared';
import type { Db } from '../db/index.js';
import type { Job, Prisma } from '../generated/mysql/client.js';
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
  payload: unknown;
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
  started?(job: JobRow): void | Promise<void>;
  /** estado do domínio no fim (ex.: versão → ready/failed/off) */
  settle?(job: JobRow, outcome: Outcome, error: string | null): void | Promise<void>;
  /** estado do domínio ao voltar para a fila por "tentar de novo" */
  requeued?(job: JobRow): void | Promise<void>;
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
  /** com o disco abaixo da reserva só `probe` começa; os outros esperam em `queued` */
  lowDisk?: () => Promise<boolean>;
  /** de quanto em quanto tempo reler o disco enquanto há job esperando (padrão 30000) */
  recheckMs?: number;
}

/** Prioridade da versão original e das faixas sobre as posições ativadas à mão (§7.7). */
export const PRIORITY = { original: 10, manual: 0 } as const;

const PROGRESS_WRITE_MS = 1000;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Linha do Prisma no formato que a fila e a API usam (snake_case, datas ISO, payload já como JSON). */
export const toRow = (j: Job): JobRow => ({
  id: j.id, kind: j.kind as JobKind, resource: j.resource as JobResource, state: j.state as JobState, progress: j.progress,
  fps: j.fps, eta_seconds: j.etaSeconds, payload: j.payload, error: j.error, pid: j.pid, attempts: j.attempts,
  started_at: iso(j.startedAt), finished_at: iso(j.finishedAt), target_type: j.targetType as JobTargetType | null,
  target_id: j.targetId, playable_id: j.playableId, priority: j.priority, created_at: j.createdAt.toISOString(),
  updated_at: j.updatedAt.toISOString(),
});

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
  /** gravações de PID e progresso em andamento: o fim do job espera por elas */
  writes: Promise<void>;
}

/** Fila persistente na tabela `jobs`, escalonada por recurso. */
export class JobQueue {
  private readonly db: Db;
  private readonly limits: Record<JobResource, number>;
  private readonly running = new Map<number, Running>();
  private started = false;
  private closing = false;
  /** pump() roda uma execução por vez; um pedido durante a execução só marca "rodar de novo" */
  private pumping: Promise<void> | null = null;
  private pumpAgain = false;
  private recheck: NodeJS.Timeout | null = null;
  /** recuperação da partida: o pump só roda depois dela, senão pegaria como "running" o que ele mesmo acabou de reclamar */
  private ready: Promise<void> = Promise.resolve();
  /** "tentar de novo" um por vez: a checagem de outro job ativo no mesmo item e a escrita não são atômicas */
  private retrying: Promise<unknown> = Promise.resolve();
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

  async get(id: number): Promise<JobRow | undefined> {
    const j = await this.db.job.findUnique({ where: { id } });
    return j ? toRow(j) : undefined;
  }

  /**
   * Grava o job. Com `tx`, ele entra na transação de quem chama (no SQLite, uma consulta fora do `tx` esperaria o fim
   * da transação), e quem chama avisa com `enqueued()` depois do commit: antes dele o pump não enxergaria o job.
   */
  async enqueue(input: EnqueueInput, tx?: Prisma.TransactionClient): Promise<JobRow> {
    const t = new Date();
    const job = toRow(await (tx ?? this.db).job.create({
      data: {
        kind: input.kind, resource: input.resource, state: 'queued', payload: input.payload as Prisma.InputJsonValue | undefined,
        targetType: input.targetType, targetId: input.targetId, playableId: input.playableId,
        priority: input.priority ?? PRIORITY.manual, createdAt: t, updatedAt: t,
      },
    }));
    if (!tx) this.enqueued([job]);
    return job;
  }

  /** Avisa e escalona jobs gravados por `enqueue(input, tx)`, depois do commit da transação. */
  enqueued(jobs: JobRow[]): void {
    for (const job of jobs) this.changed(job);
    queueMicrotask(() => void this.pump());
  }

  /**
   * Ao iniciar: o que estava rodando quando o servidor caiu volta para a fila, e o PID gravado é encerrado se ainda
   * for um ffmpeg/ffprobe (substitui a varredura de FFmpeg órfão do app antigo).
   */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    // antes dos awaits: um close() durante a recuperação já encontra os ouvintes e os tira
    process.once('exit', this.onExit);
    for (const s of ['SIGINT', 'SIGTERM'] as const) process.prependListener(s, this.onSignal);
    this.ready = this.recover();
    try {
      await this.ready;
    } catch (err) {
      // a recuperação falhou: volta ao estado de antes do start() (que pode ser chamado de novo) e a falha sobe por ele
      this.started = false;
      process.off('exit', this.onExit);
      for (const s of ['SIGINT', 'SIGTERM'] as const) process.off(s, this.onSignal);
      this.ready = Promise.resolve();
      throw err;
    }
    void this.pump();
  }

  private async recover(): Promise<void> {
    // Uma única API usa cada banco (decisão de projeto, dito no README): por isso tudo que está 'running' aqui é resto
    // de uma execução anterior e pode voltar para a fila. Com duas APIs no mesmo banco isto roubaria o job da outra.
    const stale = await this.db.job.findMany({ where: { state: 'running' }, orderBy: { id: 'asc' } });
    for (const row of stale) {
      const job = toRow(row);
      if (job.pid && isMediaProcess(job.pid)) killTree(job.pid);
      // condicional: um cancelamento que chegou durante a recuperação não pode ser desfeito
      const { count } = await this.db.job.updateMany({ where: { id: job.id, state: 'running' }, data: { state: 'queued', pid: null, updatedAt: new Date() } });
      if (count === 1) await this.handler(job)?.requeued?.(job);
    }
  }

  /** Mata a árvore de cada processo e espera. Os jobs voltam para `queued` e continuam no próximo início. */
  async close(): Promise<void> {
    this.closing = true;
    if (this.recheck) clearTimeout(this.recheck);
    process.off('exit', this.onExit);
    for (const s of ['SIGINT', 'SIGTERM'] as const) process.off(s, this.onSignal);
    await this.ready.catch(() => undefined); // a recuperação não pode gravar depois do $disconnect de quem chamou
    await this.pumping; // um pump no meio de reclamar um job registraria um processo depois do abort abaixo
    const all = [...this.running.values()];
    for (const r of all) r.controller.abort();
    await Promise.all(all.map((r) => r.done));
  }

  async cancel(id: number): Promise<JobRow> {
    await this.ready.catch(() => undefined); // durante a recuperação o job ainda aparece como 'running'
    for (;;) {
      const job = await this.get(id);
      if (!job) throw new AppError('NOT_FOUND', 'Job não encontrado', 404);
      if (job.state === 'queued') {
        // condicional: se o pump reclamou o job entre a leitura e aqui, relê e cai no ramo 'running'
        if (await this.finish(job, 'canceled', null, 'queued')) break;
      } else if (job.state === 'running') {
        const r = this.running.get(id);
        if (r) {
          r.controller.abort();
          await r.done;
          break;
        }
        // reclamado pelo pump mas ainda sem registro (entre o UPDATE e o execute): espera o pump e relê, senão o cancelamento se perde
        if (this.pumping) {
          await this.pumping;
          continue;
        }
        // sem processo e sem pump: sobra de uma falha; encerra a partir de 'running'
        if (await this.finish(job, 'canceled', null, 'running')) break;
      } else {
        throw new AppError('CONFLICT', 'O job já terminou', 409);
      }
    }
    return (await this.get(id))!;
  }

  /** Cancela todos os jobs ativos que casam com o filtro e só volta quando os processos terminaram. */
  async cancelWhere(where: Prisma.JobWhereInput): Promise<void> {
    const rows = await this.db.job.findMany({
      where: { AND: [{ state: { in: ['queued', 'running'] } }, where] }, select: { id: true },
    });
    await Promise.all(rows.map((r) => this.cancel(r.id).catch(() => undefined)));
  }

  retry(id: number): Promise<JobRow> {
    const p = this.retrying.then(() => this.retryNow(id));
    this.retrying = p.catch(() => undefined);
    return p;
  }

  private async retryNow(id: number): Promise<JobRow> {
    const notRetryable = () => new AppError('CONFLICT', 'Só dá para tentar de novo um job que falhou ou foi cancelado', 409);
    const read = async () => {
      const j = await this.get(id);
      if (!j) throw new AppError('NOT_FOUND', 'Job não encontrado', 404);
      if (j.state !== 'failed' && j.state !== 'canceled') throw notRetryable(); // um job rodando responde 409 na hora
      return j;
    };
    let job = await read();
    // failed/canceled no banco mas ainda no registro: está no settle; reenfileirar agora o deixaria fora do registro quando ele sair
    const settling = this.running.get(id);
    if (settling) {
      await settling.done;
      job = await read();
    }
    if (job.target_type && await this.db.job.findFirst({
      where: { targetType: job.target_type, targetId: job.target_id, id: { not: id }, state: { in: ['queued', 'running'] } },
      select: { id: true },
    })) throw new AppError('CONFLICT', 'Já existe outro job ativo para o mesmo item', 409);
    // condicional: dois "tentar de novo" ao mesmo tempo só reenfileiram uma vez
    const { count } = await this.db.job.updateMany({
      where: { id, state: { in: ['failed', 'canceled'] } },
      data: {
        state: 'queued', progress: 0, fps: null, etaSeconds: null, error: null, pid: null, startedAt: null, finishedAt: null,
        updatedAt: new Date(),
      },
    });
    if (count === 0) throw notRetryable();
    const fresh = (await this.get(id))!;
    await this.handler(fresh)?.requeued?.(fresh);
    this.changed(fresh);
    queueMicrotask(() => void this.pump());
    return fresh;
  }

  /** Espera o pump e os jobs que estão rodando agora (testes e encerramento). */
  async idle(): Promise<void> {
    while (this.pumping || this.running.size) {
      await this.pumping;
      await Promise.all([...this.running.values()].map((r) => r.done));
    }
  }

  private handler(job: JobRow): JobHandler | undefined {
    return this.opts.handlers[job.kind];
  }

  /**
   * Uma execução por vez: com o banco assíncrono, dois pumps sobrepostos leriam a mesma contagem de jobs rodando e
   * passariam do limite do recurso. Um pedido durante a execução marca "rodar de novo" e é atendido no fim dela.
   */
  private pump(): Promise<void> {
    if (!this.started || this.closing) return Promise.resolve();
    if (this.pumping) {
      this.pumpAgain = true;
      return this.pumping;
    }
    this.pumping = (async () => {
      try {
        try {
          await this.ready;
        } catch {
          return; // a falha da recuperação sobe por start(); girar aqui só repetiria o erro
        }
        do {
          this.pumpAgain = false;
          await this.fill();
        } while (this.pumpAgain && !this.closing);
      } catch (err) {
        this.opts.log?.error({ err }, 'falha ao escalonar a fila de jobs');
        // sem isto os jobs queued ficariam parados até o próximo enqueue/fim de job
        if (!this.closing) setTimeout(() => void this.pump(), 500).unref();
      } finally {
        this.pumping = null;
      }
    })();
    return this.pumping;
  }

  /** Leitura do disco que falha conta como disco livre: a fila não para por isso. */
  private async lowDisk(): Promise<boolean> {
    try {
      return (await this.opts.lowDisk?.()) ?? false;
    } catch {
      return false;
    }
  }

  private async fill(): Promise<void> {
    const low = await this.lowDisk();
    for (const resource of ['gpu', 'cpu', 'io'] as const) {
      while (!this.closing && [...this.running.values()].filter((r) => r.resource === resource).length < this.limits[resource]) {
        const next = await this.db.job.findFirst({
          where: { state: 'queued', resource, ...(low ? { kind: 'probe' } : {}) }, orderBy: [{ priority: 'desc' }, { id: 'asc' }], select: { id: true },
        });
        if (!next) break;
        const job = await this.claim(next.id);
        if (job) this.execute(job);
      }
    }
    // sem disco, o que sobrou em queued só sai daqui relendo o disco: nenhum evento o acordaria
    if (low && !this.closing && !this.recheck && await this.db.job.findFirst({ where: { state: 'queued', kind: { not: 'probe' } }, select: { id: true } })) {
      this.recheck = setTimeout(() => {
        this.recheck = null;
        void this.pump();
      }, this.opts.recheckMs ?? 30_000).unref();
    }
  }

  /** Troca condicional queued → running: só uma chamada leva o job, mesmo que outra tenha lido a mesma linha. */
  private async claim(id: number): Promise<JobRow | undefined> {
    const t = new Date();
    const { count } = await this.db.job.updateMany({
      where: { id, state: 'queued' },
      data: { state: 'running', attempts: { increment: 1 }, startedAt: t, finishedAt: null, progress: 0, error: null, pid: null, updatedAt: t },
    });
    if (count !== 1) return undefined;
    try {
      return await this.get(id);
    } catch (err) {
      // reclamou mas não leu: sem isto o job ficaria 'running' sem processo
      await this.db.job.updateMany({ where: { id, state: 'running' }, data: { state: 'queued', pid: null, updatedAt: new Date() } }).catch(() => undefined);
      throw err;
    }
  }

  private execute(job: JobRow): void {
    const controller = new AbortController();
    const entry: Running = { controller, done: Promise.resolve(), pid: null, resource: job.resource, writes: Promise.resolve() };
    this.running.set(job.id, entry);
    const write = (data: Prisma.JobUpdateManyMutationInput) => {
      entry.writes = entry.writes
        .then(() => this.db.job.update({ where: { id: job.id }, data: { ...data, updatedAt: new Date() } }))
        .then(() => undefined, (err) => this.opts.log?.error({ err, jobId: job.id }, 'falha ao gravar o andamento do job'));
    };
    let lastWrite = 0;
    const ctx: RunContext = {
      signal: controller.signal,
      setPid: (pid) => {
        entry.pid = pid;
        write({ pid });
      },
      progress: (p) => {
        const progress = p.progress ?? 0;
        const at = Date.now();
        if (at - lastWrite >= PROGRESS_WRITE_MS || progress === 1) {
          lastWrite = at;
          write({ progress, fps: p.fps, etaSeconds: p.etaSeconds });
          this.opts.emit?.({ event: 'jobs:progress', payload: { ...link(job), state: 'running', progress, fps: p.fps, etaSeconds: p.etaSeconds } });
        }
      },
    };
    entry.done = (async () => {
      const h = this.handler(job);
      try {
        this.changed(job);
        try {
          if (!h) throw new Error(`Sem executor para jobs do tipo ${job.kind}`);
          await h.started?.(job);
          await h.run(job, ctx);
          if (controller.signal.aborted) throw new CanceledError();
          await entry.writes;
          await this.finish(job, 'done', null);
        } catch (err) {
          await entry.writes;
          if (this.closing) {
            await this.db.job.update({ where: { id: job.id }, data: { state: 'queued', pid: null, updatedAt: new Date() } });
            await h?.requeued?.(job);
          } else if (controller.signal.aborted || err instanceof CanceledError) {
            await this.finish(job, 'canceled', null);
          } else {
            const message = describe(err);
            await this.finish(job, 'failed', this.opts.redact ? this.opts.redact(message) : message);
          }
        }
      } catch (err) {
        this.opts.log?.error({ err, jobId: job.id }, 'falha ao encerrar o job');
      } finally {
        if (this.running.get(job.id) === entry) this.running.delete(job.id);
        void this.pump();
      }
    })();
  }

  /** Grava o fim do job. Com `from`, só se ele ainda está nesse estado; devolve se gravou. */
  private async finish(job: JobRow, outcome: Outcome, error: string | null, from?: JobState): Promise<boolean> {
    const t = new Date();
    const { count } = await this.db.job.updateMany({
      where: from ? { id: job.id, state: from } : { id: job.id },
      data: { state: outcome, error, pid: null, finishedAt: t, updatedAt: t, ...(outcome === 'done' ? { progress: 1 } : {}) },
    });
    if (count === 0) return false;
    try {
      await this.handler(job)?.settle?.(job, outcome, error);
    } catch (err) {
      this.opts.log?.error({ err, jobId: job.id }, 'falha ao atualizar o estado depois do job');
    }
    this.changed((await this.get(job.id))!);
    return true;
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
