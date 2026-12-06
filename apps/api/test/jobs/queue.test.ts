import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { JobQueue, PRIORITY, type JobEvent, type JobHandler, type JobRow } from '../../src/jobs/queue.js';
import { isMediaProcess, killTree, runFfmpeg } from '../../src/media/ffmpeg.js';
import type { Db } from '../../src/db/index.js';
import { testDb as novoDb } from '../db.helpers.js';

// fecha cada banco no fim do teste: no Windows o arquivo SQLite aberto impede o setup global de apagar a pasta
const abertos: Db[] = [];
const testDb = async () => {
  const db = await novoDb();
  abertos.push(db);
  return db;
};
afterEach(async () => {
  await Promise.all(abertos.splice(0).map((d) => d.$disconnect()));
});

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
const state = async (q: JobQueue, id: number) => (await q.get(id))!.state;
const states = (q: JobQueue, jobs: JobRow[]) => Promise.all(jobs.map((j) => state(q, j.id)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** espera uma condição assíncrona (o banco é assíncrono: o que o job gravou chega um pouco depois) */
async function until(cond: () => Promise<boolean> | boolean, ms = 5000) {
  const fim = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error('condição não chegou a tempo');
    await sleep(20);
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('fila', () => {
  it('prioridade: original e faixas antes das posições ativadas; empate pela ordem de chegada', async () => {
    const db = await testDb();
    const order: number[] = [];
    const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void order.push(j.id) } }, limits: { cpu: 1 } });
    const base = { kind: 'audio' as const, resource: 'cpu' as const, targetType: null, targetId: null, playableId: null };
    const a = await q.enqueue({ ...base, priority: PRIORITY.manual });
    const b = await q.enqueue({ ...base, priority: PRIORITY.original });
    const c = await q.enqueue({ ...base, priority: PRIORITY.original });
    await q.start();
    await sleep(50);
    await q.idle();
    expect(order).toEqual([b.id, c.id, a.id]);
    expect(await states(q, [a, b, c])).toEqual(['done', 'done', 'done']);
  });

  it('limite por recurso: gpu 1 por vez, cpu e io em paralelo', async () => {
    const db = await testDb();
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
    const jobs = [await add('video', 'gpu'), await add('video', 'gpu'), await add('audio', 'cpu'), await add('audio', 'cpu'), await add('audio', 'cpu')];
    await q.start();
    await until(async () => (await states(q, jobs)).join() === 'running,queued,running,running,queued');
    gate.resolve();
    await sleep(30);
    await q.idle();
    expect(maxGpu).toBe(1);
    expect((await states(q, jobs)).every((s) => s === 'done')).toBe(true);
  });

  it('fila: pump chamado várias vezes seguidas inicia o job uma vez só e respeita o limite', async () => {
    const db = await testDb();
    const gate = deferred();
    const runs: number[] = [];
    let ativos = 0;
    let maxAtivos = 0;
    const q = new JobQueue({
      db, limits: { gpu: 1 },
      handlers: {
        video: {
          run: async (j) => {
            runs.push(j.id);
            maxAtivos = Math.max(maxAtivos, ++ativos);
            await gate.promise;
            ativos--;
          },
        },
      },
    });
    const base = { kind: 'video' as const, resource: 'gpu' as const, targetType: null, targetId: null, playableId: null };
    const jobs = [await q.enqueue(base), await q.enqueue(base), await q.enqueue(base)];
    await q.start();
    const pump = () => (q as unknown as { pump(): Promise<void> }).pump();
    await Promise.all([pump(), pump(), pump(), pump(), pump()]);
    await sleep(50);
    expect(runs).toEqual([jobs[0]!.id]);
    expect(maxAtivos).toBe(1);
    expect((await q.get(jobs[0]!.id))!.attempts).toBe(1);
    gate.resolve();
    await sleep(50);
    await q.idle();
    expect(runs).toEqual(jobs.map((j) => j.id));
    expect(maxAtivos).toBe(1);
    expect((await Promise.all(jobs.map((j) => q.get(j.id)))).map((j) => j!.attempts)).toEqual([1, 1, 1]);
  });

  it('fila: job que já saiu de queued não é reclamado', async () => {
    const db = await testDb();
    const ran: number[] = [];
    const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void ran.push(j.id) } } });
    const base = { kind: 'audio' as const, resource: 'cpu' as const, targetType: null, targetId: null, playableId: null };
    const claim = (id: number) => (q as unknown as { claim(id: number): Promise<JobRow | undefined> }).claim(id);
    // dois reclamos da mesma linha ao mesmo tempo: só um leva
    const disputado = await q.enqueue(base);
    const resultados = await Promise.all([claim(disputado.id), claim(disputado.id), claim(disputado.id)]);
    expect(resultados.filter(Boolean)).toHaveLength(1);
    expect((await q.get(disputado.id))).toMatchObject({ state: 'running', attempts: 1 });
    // cancelado entre a leitura e o reclamo: continua cancelado
    const cancelado = await q.enqueue(base);
    await db.job.update({ where: { id: cancelado.id }, data: { state: 'canceled' } });
    expect(await claim(cancelado.id)).toBeUndefined();
    expect(await state(q, cancelado.id)).toBe('canceled');
    expect(ran).toEqual([]);
  });

  it('cancelar job rodando mata o FFmpeg e só volta depois que o processo saiu; fila cancela na hora', async () => {
    const db = await testDb();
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
    const running = await q.enqueue(base);
    const waiting = await q.enqueue(base);
    await q.start();
    while (!pid) await sleep(20);
    await until(async () => (await q.get(running.id))!.pid === pid);
    expect(isMediaProcess(pid)).toBe(true);
    await q.cancel(waiting.id);
    expect(await state(q, waiting.id)).toBe('canceled');
    const job = await q.cancel(running.id);
    expect(job.state).toBe('canceled');
    expect(job.pid).toBeNull();
    expect(alive(pid)).toBe(false);
    expect(settled).toEqual(['canceled', 'canceled']);
    expect(events.some((e) => e.event === 'jobs:changed' && e.payload.jobId === running.id && e.payload.targetId === 7)).toBe(true);
    await expect(q.cancel(running.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    // outro job ativo no mesmo alvo impede o "tentar de novo"
    const t = new Date();
    const twin = await db.job.create({ data: { kind: 'video', resource: 'gpu', state: 'failed', targetType: 'version', targetId: 7, createdAt: t, updatedAt: t } });
    const blocker = await q.enqueue(base);
    await expect(q.retry(twin.id)).rejects.toThrow(/outro job ativo/);
    await q.cancel(blocker.id);
    // tentar de novo volta para a fila e roda
    const requeued: number[] = [];
    (q as unknown as { opts: { handlers: Record<string, JobHandler> } }).opts.handlers.video = {
      run: async () => undefined, requeued: (j: JobRow) => void requeued.push(j.id),
    };
    expect((await q.retry(running.id)).state).toBe('queued');
    await sleep(30);
    await q.idle();
    expect(await state(q, running.id)).toBe('done');
    expect((await q.get(running.id))!.attempts).toBe(2);
    expect(requeued).toEqual([running.id]);
  }, 20_000);

  it('cancelWhere (apagar playable) espera todos os processos do playable', async () => {
    const db = await testDb();
    const t = new Date();
    const title = await db.title.create({ data: { kind: 'movie', name: 'X', nameFold: 'x', createdAt: t, updatedAt: t } });
    const playable = await db.playable.create({ data: { titleId: title.id, createdAt: t, updatedAt: t } });
    const pids: number[] = [];
    const q = new JobQueue({
      db, limits: { cpu: 3 },
      handlers: { audio: { run: (_j, ctx) => runFfmpeg(endlessArgs, { signal: ctx.signal, onSpawn: (p) => pids.push(p) }).then(() => undefined) } },
    });
    for (let i = 0; i < 3; i++) await q.enqueue({ kind: 'audio', resource: 'cpu', targetType: null, targetId: null, playableId: playable.id });
    const other = await q.enqueue({ kind: 'audio', resource: 'cpu', targetType: null, targetId: null, playableId: null });
    await q.start();
    while (pids.length < 3) await sleep(20);
    await q.cancelWhere({ playableId: playable.id });
    expect(pids.slice(0, 3).some(alive)).toBe(false);
    expect(await db.job.count({ where: { playableId: playable.id, state: 'canceled' } })).toBe(3);
    await q.cancel(other.id);
    await q.close();
  }, 20_000);

  it('reinício: running volta para queued, o PID gravado (se ainda é ffmpeg) é encerrado e o job roda de novo', async () => {
    const db = await testDb();
    const orphan = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...endlessArgs], { stdio: 'ignore', windowsHide: true });
    await sleep(300);
    const t = new Date();
    const first = await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', pid: orphan.pid, attempts: 1, startedAt: t, createdAt: t, updatedAt: t } });
    // PID que não é ffmpeg (o próprio teste) nunca é morto
    const second = await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', pid: process.pid, createdAt: t, updatedAt: t } });
    const ran: number[] = [];
    const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void ran.push(j.id) } } });
    const exited = new Promise((r) => orphan.once('exit', r));
    await q.start();
    await exited;
    expect(alive(orphan.pid!)).toBe(false);
    await sleep(30);
    await q.idle();
    expect(ran.sort()).toEqual([first.id, second.id]);
    expect(await q.get(first.id)).toMatchObject({ state: 'done', attempts: 2 });
  }, 20_000);

  it('encerrar o servidor mata a árvore e devolve os jobs para a fila', async () => {
    const db = await testDb();
    let pid = 0;
    const q = new JobQueue({
      db, handlers: { video: { run: (_j, ctx) => runFfmpeg(endlessArgs, { signal: ctx.signal, onSpawn: (p) => ctx.setPid((pid = p)) }).then(() => undefined) } },
    });
    const job = await q.enqueue({ kind: 'video', resource: 'gpu', targetType: null, targetId: null, playableId: null });
    await q.start();
    while (!pid) await sleep(20);
    await q.close();
    expect(alive(pid)).toBe(false);
    expect(await q.get(job.id)).toMatchObject({ state: 'queued', pid: null });
  }, 20_000);

  it('Ctrl+C mata o FFmpeg junto com o servidor: o job volta para a fila e a versão não fica como falha', async () => {
    const db = await testDb();
    let pid = 0;
    const requeued: number[] = [];
    const q = new JobQueue({
      db, handlers: { video: {
        run: (_j, ctx) => runFfmpeg(endlessArgs, { onSpawn: (p) => ctx.setPid((pid = p)) }).then(() => undefined),
        requeued: (j) => void requeued.push(j.id),
      } },
    });
    const job = await q.enqueue({ kind: 'video', resource: 'gpu', targetType: null, targetId: null, playableId: null });
    await q.start();
    while (!pid) await sleep(20);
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
    expect(await q.get(job.id)).toMatchObject({ state: 'queued', pid: null });
    expect(requeued).toEqual([job.id]);
  }, 20_000);

  it('falha guarda o fim do stderr', async () => {
    const db = await testDb();
    const q = new JobQueue({ db, handlers: { probe: { run: () => runFfmpeg(['-i', 'nao-existe.mkv', '-f', 'null', '-']).then(() => undefined) } } });
    const job = await q.enqueue({ kind: 'probe', resource: 'io', targetType: null, targetId: null, playableId: null });
    await q.start();
    await sleep(30);
    await q.idle();
    expect((await q.get(job.id))!.state).toBe('failed');
    expect((await q.get(job.id))!.error).toMatch(/nao-existe/);
  });
});
