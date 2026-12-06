import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../src/db/index.js';
import { JobQueue, PRIORITY, type JobEvent, type JobHandler, type JobRow } from '../../src/jobs/queue.js';
import { isMediaProcess, killTree, runFfmpeg } from '../../src/media/ffmpeg.js';

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** ffmpeg que roda até ser morto (-re segura o ritmo em tempo real). */
const endlessArgs = ['-re', '-f', 'lavfi', '-i', 'anullsrc', '-f', 'null', '-'];
const state = (q: JobQueue, id: number) => q.get(id)!.state;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('fila', () => {
  it('prioridade: original e faixas antes das posições ativadas; empate pela ordem de chegada', async () => {
    const db = openDb(':memory:');
    const order: number[] = [];
    const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void order.push(j.id) } }, limits: { cpu: 1 } });
    const base = { kind: 'audio' as const, resource: 'cpu' as const, targetType: null, targetId: null, playableId: null };
    const a = q.enqueue({ ...base, priority: PRIORITY.manual });
    const b = q.enqueue({ ...base, priority: PRIORITY.original });
    const c = q.enqueue({ ...base, priority: PRIORITY.original });
    q.start();
    await new Promise((r) => setTimeout(r, 50));
    await q.idle();
    expect(order).toEqual([b.id, c.id, a.id]);
    expect([a, b, c].map((j) => state(q, j.id))).toEqual(['done', 'done', 'done']);
  });

  it('limite por recurso: gpu 1 por vez, cpu e io em paralelo', async () => {
    const db = openDb(':memory:');
    const gate = deferred();
    let maxGpu = 0;
    let gpu = 0;
    const slow: JobHandler = {
      run: async (j) => {
        if (j.resource === 'gpu') maxGpu = Math.max(maxGpu, ++gpu);
        await gate.promise;
        if (j.resource === 'gpu') gpu--;
      },
    };
    const q = new JobQueue({ db, handlers: { video: slow, audio: slow }, limits: { gpu: 1, cpu: 2, io: 1 } });
    const add = (kind: 'video' | 'audio', resource: 'gpu' | 'cpu') =>
      q.enqueue({ kind, resource, targetType: null, targetId: null, playableId: null });
    const jobs = [add('video', 'gpu'), add('video', 'gpu'), add('audio', 'cpu'), add('audio', 'cpu'), add('audio', 'cpu')];
    q.start();
    await new Promise((r) => setTimeout(r, 30));
    expect(jobs.map((j) => state(q, j.id))).toEqual(['running', 'queued', 'running', 'running', 'queued']);
    gate.resolve();
    await new Promise((r) => setTimeout(r, 30));
    await q.idle();
    expect(maxGpu).toBe(1);
    expect(jobs.every((j) => state(q, j.id) === 'done')).toBe(true);
  });

  it('cancelar job rodando mata o FFmpeg e só volta depois que o processo saiu; fila cancela na hora', async () => {
    const db = openDb(':memory:');
    let pid = 0;
    const settled: string[] = [];
    const events: JobEvent[] = [];
    const q = new JobQueue({
      db, emit: (e) => events.push(e), limits: { gpu: 1 },
      handlers: {
        video: {
          run: (_j, ctx) => runFfmpeg(endlessArgs, { signal: ctx.signal, onSpawn: (p) => ctx.setPid((pid = p)) }).then(() => undefined),
          settle: (_j, outcome) => void settled.push(outcome),
        },
      },
    });
    const base = { kind: 'video' as const, resource: 'gpu' as const, targetType: 'version' as const, targetId: 7, playableId: null };
    const running = q.enqueue(base);
    const waiting = q.enqueue(base);
    q.start();
    while (!pid) await new Promise((r) => setTimeout(r, 20));
    expect(q.get(running.id)!.pid).toBe(pid);
    expect(isMediaProcess(pid)).toBe(true);
    await q.cancel(waiting.id);
    expect(state(q, waiting.id)).toBe('canceled');
    const job = await q.cancel(running.id);
    expect(job.state).toBe('canceled');
    expect(job.pid).toBeNull();
    expect(alive(pid)).toBe(false);
    expect(settled).toEqual(['canceled', 'canceled']);
    expect(events.some((e) => e.event === 'jobs:changed' && e.payload.jobId === running.id && e.payload.targetId === 7)).toBe(true);
    await expect(q.cancel(running.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    // tentar de novo volta para a fila e roda
    const requeued: number[] = [];
    (q as unknown as { opts: { handlers: Record<string, JobHandler> } }).opts.handlers.video = {
      run: async () => undefined, requeued: (j: JobRow) => void requeued.push(j.id),
    };
    // outro job ativo no mesmo alvo impede o "tentar de novo"
    const twin = db.prepare("INSERT INTO jobs (kind, resource, state, target_type, target_id, created_at, updated_at) VALUES ('video','gpu','failed','version',7,'x','x')").run();
    const blocker = q.enqueue(base);
    expect(() => q.retry(Number(twin.lastInsertRowid))).toThrow(/outro job ativo/);
    await q.cancel(blocker.id);
    expect(q.retry(running.id).state).toBe('queued');
    await new Promise((r) => setTimeout(r, 30));
    await q.idle();
    expect(state(q, running.id)).toBe('done');
    expect(q.get(running.id)!.attempts).toBe(2);
    expect(requeued).toEqual([running.id]);
  }, 20_000);

  it('cancelWhere (apagar playable) espera todos os processos do playable', async () => {
    const db = openDb(':memory:');
    const t = new Date().toISOString();
    db.prepare("INSERT INTO titles (kind, name, created_at, updated_at) VALUES ('movie','X',?,?)").run(t, t);
    db.prepare('INSERT INTO playables (title_id, created_at, updated_at) VALUES (1,?,?)').run(t, t);
    const pids: number[] = [];
    const q = new JobQueue({
      db, limits: { cpu: 3 },
      handlers: { audio: { run: (_j, ctx) => runFfmpeg(endlessArgs, { signal: ctx.signal, onSpawn: (p) => pids.push(p) }).then(() => undefined) } },
    });
    for (let i = 0; i < 3; i++) q.enqueue({ kind: 'audio', resource: 'cpu', targetType: null, targetId: null, playableId: 1 });
    const other = q.enqueue({ kind: 'audio', resource: 'cpu', targetType: null, targetId: null, playableId: null });
    q.start();
    while (pids.length < 3) await new Promise((r) => setTimeout(r, 20));
    await q.cancelWhere('playable_id = ?', 1);
    expect(pids.slice(0, 3).some(alive)).toBe(false);
    expect(db.prepare("SELECT count(*) n FROM jobs WHERE playable_id = 1 AND state = 'canceled'").get()).toEqual({ n: 3 });
    await q.cancel(other.id);
    await q.close();
  }, 20_000);

  it('reinício: running volta para queued, o PID gravado (se ainda é ffmpeg) é encerrado e o job roda de novo', async () => {
    const db = openDb(':memory:');
    const orphan = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...endlessArgs], { stdio: 'ignore', windowsHide: true });
    await new Promise((r) => setTimeout(r, 300));
    const t = new Date().toISOString();
    const { lastInsertRowid } = db.prepare(
      "INSERT INTO jobs (kind, resource, state, pid, attempts, started_at, created_at, updated_at) VALUES ('audio','cpu','running',?,1,?,?,?)",
    ).run(orphan.pid, t, t, t);
    // PID que não é ffmpeg (o próprio teste) nunca é morto
    db.prepare("INSERT INTO jobs (kind, resource, state, pid, created_at, updated_at) VALUES ('audio','cpu','running',?,?,?)").run(process.pid, t, t);
    const ran: number[] = [];
    const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void ran.push(j.id) } } });
    const exited = new Promise((r) => orphan.once('exit', r));
    q.start();
    await exited;
    expect(alive(orphan.pid!)).toBe(false);
    await new Promise((r) => setTimeout(r, 30));
    await q.idle();
    expect(ran.sort()).toEqual([Number(lastInsertRowid), Number(lastInsertRowid) + 1]);
    expect(q.get(Number(lastInsertRowid))).toMatchObject({ state: 'done', attempts: 2 });
  }, 20_000);

  it('encerrar o servidor mata a árvore e devolve os jobs para a fila', async () => {
    const db = openDb(':memory:');
    let pid = 0;
    const q = new JobQueue({
      db, handlers: { video: { run: (_j, ctx) => runFfmpeg(endlessArgs, { signal: ctx.signal, onSpawn: (p) => ctx.setPid((pid = p)) }).then(() => undefined) } },
    });
    const job = q.enqueue({ kind: 'video', resource: 'gpu', targetType: null, targetId: null, playableId: null });
    q.start();
    while (!pid) await new Promise((r) => setTimeout(r, 20));
    await q.close();
    expect(alive(pid)).toBe(false);
    expect(q.get(job.id)).toMatchObject({ state: 'queued', pid: null });
  }, 20_000);

  it('Ctrl+C mata o FFmpeg junto com o servidor: o job volta para a fila e a versão não fica como falha', async () => {
    const db = openDb(':memory:');
    let pid = 0;
    const requeued: number[] = [];
    const q = new JobQueue({
      db, handlers: { video: {
        run: (_j, ctx) => runFfmpeg(endlessArgs, { onSpawn: (p) => ctx.setPid((pid = p)) }).then(() => undefined),
        requeued: (j) => void requeued.push(j.id),
      } },
    });
    const job = q.enqueue({ kind: 'video', resource: 'gpu', targetType: null, targetId: null, playableId: null });
    q.start();
    while (!pid) await new Promise((r) => setTimeout(r, 20));
    const keepAlive = () => undefined; // faz o papel do index.ts, que trata o sinal
    process.on('SIGINT', keepAlive);
    try {
      process.emit('SIGINT', 'SIGINT');
      killTree(pid); // o mesmo Ctrl+C chega ao FFmpeg
      await q.idle();
    } finally {
      process.off('SIGINT', keepAlive);
      await q.close();
    }
    expect(q.get(job.id)).toMatchObject({ state: 'queued', pid: null });
    expect(requeued).toEqual([job.id]);
  }, 20_000);

  it('falha guarda o fim do stderr', async () => {
    const db = openDb(':memory:');
    const q = new JobQueue({ db, handlers: { probe: { run: () => runFfmpeg(['-i', 'nao-existe.mkv', '-f', 'null', '-']).then(() => undefined) } } });
    const job = q.enqueue({ kind: 'probe', resource: 'io', targetType: null, targetId: null, playableId: null });
    q.start();
    await new Promise((r) => setTimeout(r, 30));
    await q.idle();
    expect(q.get(job.id)!.state).toBe('failed');
    expect(q.get(job.id)!.error).toMatch(/nao-existe/);
  });
});
