import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { JobQueue, PRIORITY, type JobEvent, type JobHandler, type JobRow } from '../../src/jobs/queue.js';
import { CanceledError, isMediaProcess, killTree, runFfmpeg } from '../../src/media/ffmpeg.js';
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

describe('fila: disco baixo', () => {
  it('só começa probe com pouco disco e libera o resto quando o disco volta', async () => {
    const db = await testDb();
    const ran: string[] = [];
    const h = (k: string): JobHandler => ({ run: async () => void ran.push(k) });
    let low = true;
    const q = new JobQueue({ db, handlers: { video: h('video'), probe: h('probe') }, lowDisk: async () => low, recheckMs: 20 });
    const base = { resource: 'cpu' as const, targetType: null, targetId: null, playableId: null };
    const video = await q.enqueue({ ...base, kind: 'video' });
    const probe = await q.enqueue({ ...base, kind: 'probe' });
    await q.start();
    await until(async () => (await state(q, probe.id)) === 'done');
    await sleep(80);
    expect(await state(q, video.id)).toBe('queued');
    expect(ran).toEqual(['probe']);
    low = false;
    await until(async () => (await state(q, video.id)) === 'done');
    await q.close();
  });
  it('lowDisk que lança conta como disco livre', async () => {
    const db = await testDb();
    const q = new JobQueue({ db, handlers: { video: { run: async () => undefined } }, lowDisk: async () => { throw new Error('x'); } });
    const video = await q.enqueue({ kind: 'video', resource: 'cpu', targetType: null, targetId: null, playableId: null });
    await q.start();
    await until(async () => (await state(q, video.id)) === 'done');
    await q.close();
  });
});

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

  describe('ordens forçadas', () => {
    type Priv = {
      get(id: number): Promise<JobRow | undefined>;
      fill(): Promise<void>;
      retryNow(id: number): Promise<JobRow>;
      running: Map<number, unknown>;
    };
    const priv = (q: JobQueue) => q as unknown as Priv;
    const cpu = { kind: 'audio' as const, resource: 'cpu' as const, targetType: null, targetId: null, playableId: null };
    /** roda até o abort (ou 300 ms, para um cancelamento perdido aparecer como "rodou") */
    const ateAbortar: JobHandler['run'] = (_j, ctx) => new Promise((resolve, reject) => {
      ctx.signal.addEventListener('abort', () => reject(new CanceledError()));
      // no MySQL da rede cada leitura do cancelamento custa uma ida e volta: a janela precisa caber nelas
      setTimeout(resolve, process.env.TEST_DB_DRIVER === 'mysql' ? 5000 : 300);
    });
    const dbState = async (db: Db, id: number) => (await db.job.findUniqueOrThrow({ where: { id } })).state;

    it('cancelar entre o reclamo e o registro não se perde', async () => {
      const db = await testDb();
      const ran: number[] = [];
      const q = new JobQueue({ db, handlers: { audio: { run: (j, ctx) => { ran.push(j.id); return ateAbortar(j, ctx); } } } });
      const job = await q.enqueue(cpu);
      const gate = deferred();
      const get = priv(q).get.bind(q);
      let n = 0;
      priv(q).get = async (id) => { if (++n === 1) await gate.promise; return get(id); }; // 1ª leitura = a do reclamo
      await q.start();
      await until(async () => (await dbState(db, job.id)) === 'running');
      const cancelando = q.cancel(job.id);
      await sleep(50);
      gate.resolve();
      expect((await cancelando).state).toBe('canceled');
      await q.idle();
      expect(await state(q, job.id)).toBe('canceled');
    });

    it('tentar de novo durante o settle espera o fim do job e o novo fica no registro', async () => {
      const db = await testDb();
      const gateSettle = deferred();
      let runs = 0;
      const q = new JobQueue({
        db, limits: { cpu: 2 },
        handlers: { audio: { run: async () => { if (++runs === 1) throw new Error('falha'); await sleep(400); }, settle: () => gateSettle.promise } },
      });
      const job = await q.enqueue(cpu);
      await q.start();
      await until(async () => (await dbState(db, job.id)) === 'failed'); // finish já gravou; o settle segura o job no registro
      const retrying = q.retry(job.id);
      await sleep(50);
      gateSettle.resolve();
      await retrying;
      await until(() => runs === 2);
      await sleep(50);
      expect(priv(q).running.has(job.id)).toBe(true);
      await q.idle();
      expect(await state(q, job.id)).toBe('done');
    });

    it('dois "tentar de novo" de jobs diferentes do mesmo item: só um passa', async () => {
      const db = await testDb();
      const q = new JobQueue({ db, handlers: {} });
      const t = new Date();
      const mk = () => db.job.create({ data: { kind: 'video', resource: 'gpu', state: 'failed', targetType: 'version', targetId: 7, createdAt: t, updatedAt: t } });
      const [a, b] = [await mk(), await mk()];
      const r = await Promise.allSettled([q.retry(a.id), q.retry(b.id)]);
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await db.job.count({ where: { state: 'queued' } })).toBe(1);
    });

    it('cancelar job queued é condicional: se o pump o reclamou, o processo é abortado', async () => {
      const db = await testDb();
      const q = new JobQueue({ db, handlers: {} });
      const job = await q.enqueue(cpu);
      const gate = deferred();
      const get = priv(q).get.bind(q);
      let n = 0;
      priv(q).get = async (id) => { const r = await get(id); if (++n === 1) await gate.promise; return r; }; // leitura velha: queued
      const controller = new AbortController();
      priv(q).running.set(job.id, { controller, done: new Promise((r) => controller.signal.addEventListener('abort', r)), pid: null, resource: 'cpu', writes: Promise.resolve() });
      const cancelando = q.cancel(job.id);
      await sleep(30);
      await db.job.update({ where: { id: job.id }, data: { state: 'running' } }); // o pump reclamou agora
      gate.resolve();
      await cancelando;
      expect(controller.signal.aborted).toBe(true);
    });

    it('"tentar de novo" só vale a partir de failed/canceled: duas chamadas seguidas reenfileiram uma vez', async () => {
      const db = await testDb();
      const requeued: number[] = [];
      const q = new JobQueue({ db, handlers: { audio: { run: async () => undefined, requeued: (j) => void requeued.push(j.id) } } });
      const t = new Date();
      const job = await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'failed', createdAt: t, updatedAt: t } });
      const r = await Promise.allSettled([priv(q).retryNow(job.id), priv(q).retryNow(job.id)]); // sem a fila serial: as duas leem 'failed'
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(requeued).toEqual([job.id]);
    });

    it('pedido de pump durante o fill roda de novo: o job que sobrou é pego', async () => {
      const db = await testDb();
      const gateX = deferred();
      const gateFill = deferred();
      const ran: string[] = [];
      const q = new JobQueue({
        db, limits: { cpu: 1 },
        handlers: { audio: { run: async (j) => { ran.push(String(j.id)); if (j.id === x.id) await gateX.promise; } } },
      });
      const x = await q.enqueue(cpu);
      const y = await q.enqueue(cpu);
      const fill = priv(q).fill.bind(q);
      let n = 0;
      priv(q).fill = async () => { await fill(); if (++n === 1) await gateFill.promise; }; // o fill fica "ocupado" depois de pegar X
      await q.start();
      await until(() => ran.length === 1);
      gateX.resolve();
      await until(async () => (await dbState(db, x.id)) === 'done');
      await sleep(50); // o fim de X pediu pump enquanto o fill 1 segue preso
      gateFill.resolve();
      await sleep(50);
      await q.idle();
      expect(await state(q, y.id)).toBe('done');
    });

    it('close espera o pump que está reclamando um job', async () => {
      const db = await testDb();
      const q = new JobQueue({ db, handlers: { audio: { run: ateAbortar } } });
      const job = await q.enqueue(cpu);
      const gate = deferred();
      const get = priv(q).get.bind(q);
      let n = 0;
      priv(q).get = async (id) => { if (++n === 1) await gate.promise; return get(id); };
      await q.start();
      await until(async () => (await dbState(db, job.id)) === 'running');
      const closing = q.close();
      await sleep(50);
      gate.resolve();
      await closing;
      await sleep(500);
      expect(await state(q, job.id)).toBe('queued');
      expect(priv(q).running.size).toBe(0);
    });

    it('partida: o pump só roda depois da recuperação', async () => {
      const db = await testDb();
      const gate = deferred();
      const ran: number[] = [];
      const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void ran.push(j.id), requeued: () => gate.promise } } });
      const t = new Date();
      const stale = await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', attempts: 1, createdAt: t, updatedAt: t } });
      const starting = q.start();
      const novo = await q.enqueue(cpu);
      await sleep(100);
      expect(await state(q, novo.id)).toBe('queued'); // a recuperação ainda não terminou
      gate.resolve();
      await starting;
      await sleep(50);
      await q.idle();
      expect(ran.sort()).toEqual([stale.id, novo.id].sort());
      expect((await q.get(novo.id))!.attempts).toBe(1);
    });

    it('close durante a partida não deixa ouvintes de sinal instalados', async () => {
      const db = await testDb();
      const gate = deferred();
      const q = new JobQueue({ db, handlers: { audio: { run: async () => undefined, requeued: () => gate.promise } } });
      const t = new Date();
      await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', createdAt: t, updatedAt: t } });
      const antes = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM'), process.listenerCount('exit')];
      const starting = q.start();
      await sleep(50);
      const closing = q.close();
      gate.resolve();
      await Promise.all([starting, closing]);
      expect([process.listenerCount('SIGINT'), process.listenerCount('SIGTERM'), process.listenerCount('exit')]).toEqual(antes);
    });

    it('erro dentro do fill não deixa os jobs parados: tenta de novo', async () => {
      const db = await testDb();
      const errors: unknown[] = [];
      const q = new JobQueue({ db, handlers: { audio: { run: async () => undefined } }, log: { error: (o) => void errors.push(o) } });
      const job = await q.enqueue(cpu);
      const fill = priv(q).fill.bind(q);
      let n = 0;
      priv(q).fill = async () => { if (++n === 1) throw new Error('banco caiu'); return fill(); };
      await q.start();
      await until(async () => (await dbState(db, job.id)) === 'done', 4000);
      expect(errors).toHaveLength(1);
      await q.close();
    });

    it('tentar de novo um job rodando responde 409 na hora e não trava os outros', async () => {
      const db = await testDb();
      const gate = deferred();
      const q = new JobQueue({ db, handlers: { audio: { run: () => gate.promise } } });
      const t = new Date();
      const falho = await db.job.create({ data: { kind: 'video', resource: 'gpu', state: 'failed', createdAt: t, updatedAt: t } });
      const job = await q.enqueue(cpu);
      await q.start();
      await until(async () => (await dbState(db, job.id)) === 'running');
      const r = await Promise.race([
        Promise.allSettled([q.retry(job.id), q.retry(falho.id)]),
        sleep(1000).then(() => 'travou' as const),
      ]);
      gate.resolve();
      await q.idle();
      expect(r).not.toBe('travou');
      expect((r as PromiseSettledResult<JobRow>[]).map((x) => x.status)).toEqual(['rejected', 'fulfilled']);
      expect(((r as PromiseRejectedResult[])[0]!.reason as { status?: number }).status).toBe(409);
    });

    it('cancelar durante a recuperação vale: o job não volta para a fila nem roda', async () => {
      const db = await testDb();
      const gate = deferred();
      const ran: number[] = [];
      const t = new Date();
      const s1 = await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', createdAt: t, updatedAt: t } });
      const s2 = await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', createdAt: t, updatedAt: t } });
      const q = new JobQueue({ db, handlers: { audio: { run: async (j) => void ran.push(j.id), requeued: (j) => (j.id === s1.id ? gate.promise : undefined) } } });
      const starting = q.start();
      await until(async () => (await dbState(db, s1.id)) === 'queued'); // s1 recuperado; s2 ainda 'running' esperando a vez
      const cancelando = q.cancel(s2.id);
      await sleep(50);
      gate.resolve();
      expect((await cancelando).state).toBe('canceled');
      await starting;
      await q.idle();
      expect(await state(q, s2.id)).toBe('canceled');
      expect(ran).toEqual([s1.id]);
    });

    it('falha na recuperação: start rejeita, a fila não gira e start pode ser chamado de novo', async () => {
      const db = await testDb();
      const errors: unknown[] = [];
      const q = new JobQueue({ db, handlers: { audio: { run: async () => undefined } }, log: { error: (o) => void errors.push(o) } });
      const job = await q.enqueue(cpu);
      const recover = (q as unknown as { recover(): Promise<void> }).recover.bind(q);
      const gateR = deferred();
      let n = 0;
      (q as unknown as { recover(): Promise<void> }).recover = async () => { if (++n === 1) { await gateR.promise; throw new Error('banco caiu'); } return recover(); };
      const falhou = expect(q.start()).rejects.toThrow('banco caiu');
      await q.enqueue(cpu); // o pump deste enqueue fica esperando a recuperação, que vai falhar
      gateR.resolve();
      await falhou;
      await sleep(800);
      expect(errors).toHaveLength(0);
      expect(await state(q, job.id)).toBe('queued');
      await q.start();
      await q.idle();
      expect(await state(q, job.id)).toBe('done');
      await q.close();
    });

    it('close espera a recuperação terminar', async () => {
      const db = await testDb();
      const gate = deferred();
      const q = new JobQueue({ db, handlers: { audio: { run: async () => undefined, requeued: () => gate.promise } } });
      const t = new Date();
      await db.job.create({ data: { kind: 'audio', resource: 'cpu', state: 'running', createdAt: t, updatedAt: t } });
      void q.start();
      await sleep(50);
      let fechou = false;
      const closing = q.close().then(() => (fechou = true));
      await sleep(100);
      expect(fechou).toBe(false);
      gate.resolve();
      await closing;
    });

    it('job running sem registro e sem pump: o cancelamento só vale a partir de running', async () => {
      const db = await testDb();
      const q = new JobQueue({ db, handlers: {} });
      const t = new Date();
      const mk = (state: string) => db.job.create({ data: { kind: 'audio', resource: 'cpu', state, createdAt: t, updatedAt: t } });
      const sobra = await mk('running');
      expect((await q.cancel(sobra.id)).state).toBe('canceled');
      // a leitura velha diz 'running', mas o job terminou no meio: não pode virar canceled
      const job = await mk('running');
      const gate = deferred();
      const get = priv(q).get.bind(q);
      let n = 0;
      priv(q).get = async (id) => { const r = await get(id); if (++n === 1) await gate.promise; return r; };
      const cancelando = q.cancel(job.id);
      const rejeitado = expect(cancelando).rejects.toMatchObject({ code: 'CONFLICT' });
      await sleep(30);
      await db.job.update({ where: { id: job.id }, data: { state: 'done' } });
      gate.resolve();
      await rejeitado;
      expect(await dbState(db, job.id)).toBe('done');
    });

    it('reclamou mas a leitura seguinte falhou: o job volta para queued e roda depois', async () => {
      const db = await testDb();
      const errors: unknown[] = [];
      const q = new JobQueue({ db, handlers: { audio: { run: async () => undefined } }, log: { error: (o) => void errors.push(o) } });
      const job = await q.enqueue(cpu);
      const get = priv(q).get.bind(q);
      let n = 0;
      priv(q).get = async (id) => { if (++n === 1) throw new Error('leitura falhou'); return get(id); };
      await q.start();
      await until(() => errors.length === 1);
      expect(await dbState(db, job.id)).toBe('queued');
      await until(async () => (await dbState(db, job.id)) === 'done', 4000);
      expect((await q.get(job.id))!.attempts).toBe(2);
      await q.close();
    });
  });
});
