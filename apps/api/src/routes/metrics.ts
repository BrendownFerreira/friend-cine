import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { statfs } from 'node:fs/promises';
import os from 'node:os';
import { getHeapStatistics } from 'node:v8';
import type { Config } from '../config.js';
import { version } from './health.js';

type CpuSample = { idle: number; total: number };
const cpuSample = (): CpuSample =>
  os.cpus().reduce(
    (acc, c) => {
      const t = c.times;
      return { idle: acc.idle + t.idle, total: acc.total + t.user + t.nice + t.sys + t.idle + t.irq };
    },
    { idle: 0, total: 0 },
  );

/** Percentual de CPU entre duas amostras; sem tempo passado entre elas, 0. */
export function cpuUsage(prev: CpuSample, next: CpuSample): number {
  const total = next.total - prev.total;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, (1 - (next.idle - prev.idle) / total) * 100));
}

export function metricsRoutes(app: FastifyInstance, config: Config, hwEncoder: () => string | null = () => null) {
  // a primeira leitura compara com o boot (contadores zerados); as seguintes, com a anterior
  let last: CpuSample = { idle: 0, total: 0 };

  app.withTypeProvider<ZodTypeProvider>().get(
    routes.metrics.path,
    { schema: { response: { 200: routes.metrics.response } }, config: { permission: 'server.read' } },
    async () => {
      const sample = cpuSample();
      const usage = cpuUsage(last, sample);
      last = sample;
      const fs = await statfs(config.DATA_DIR).catch(() => null);
      const [queued, running] = await Promise.all([
        app.db.job.count({ where: { state: 'queued' } }),
        app.db.job.count({ where: { state: 'running' } }),
      ]);
      const mem = process.memoryUsage();
      const total = os.totalmem();
      const win = process.platform === 'win32';
      return {
        at: new Date().toISOString(),
        system: {
          cpu: { usage, cores: os.availableParallelism(), model: os.cpus()[0]?.model.trim() ?? '' },
          memory: { total, used: total - os.freemem() },
          disk: fs ? { total: fs.blocks * fs.bsize, free: fs.bavail * fs.bsize } : null,
          uptime: os.uptime(),
          loadAvg: win ? null : (os.loadavg() as [number, number, number]),
          platform: `${os.type()} ${os.release()}`,
        },
        process: {
          uptime: process.uptime(), rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, heapLimit: getHeapStatistics().heap_size_limit,
          version, node: process.version, dbDriver: config.DB_DRIVER, hwEncoder: hwEncoder(),
          jobs: { queued, running },
        },
      };
    },
  );
}
