import { routes } from '@friend-cine/shared';
import type { z } from 'zod';
import { apiCall } from '../api';
import { percent, pushSample, type Sample } from './metrics';

export type Metrics = z.infer<typeof routes.metrics.response>;
const EVERY_MS = 5000;

// fora do componente: sair da Fila e voltar não apaga os gráficos (a janela de 5 min corta o que ficou velho)
let kept: Sample[] = [];

/** Lê `metrics` a cada 5 s com a aba visível (ao voltar, lê na hora) e guarda as leituras para os gráficos curtos. */
export function createMetricsPoll() {
  const state = $state<{ data: Metrics | null; failed: boolean; history: Sample[] }>({ data: null, failed: false, history: kept });

  async function read() {
    try {
      const m = await apiCall('metrics', {});
      state.data = m;
      state.failed = false;
      const { system: sys, process: proc } = m;
      kept = pushSample(kept, {
        at: Date.parse(m.at),
        cpu: sys.cpu.usage,
        mem: percent(sys.memory.used, sys.memory.total),
        load: sys.loadAvg ? percent(sys.loadAvg[0], sys.cpu.cores) : 0,
        heap: percent(proc.heapUsed, proc.heapLimit),
      });
      state.history = kept;
    } catch {
      state.failed = true;
    }
  }

  /** Começa a ler; devolve a função que para. */
  function start() {
    void read();
    const timer = setInterval(() => document.hidden || void read(), EVERY_MS);
    const onVisible = () => document.hidden || void read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }

  return { state, start };
}

export type MetricsPoll = ReturnType<typeof createMetricsPoll>;

/** As quatro medidas da máquina em percentual; `null` para a que o sistema não informa. */
export function machineParts(m: Metrics) {
  const sys = m.system;
  return {
    cpu: sys.cpu.usage,
    mem: percent(sys.memory.used, sys.memory.total),
    load: sys.loadAvg ? percent(sys.loadAvg[0], sys.cpu.cores) : null,
    disk: sys.disk ? percent(sys.disk.total - sys.disk.free, sys.disk.total) : null,
  };
}
