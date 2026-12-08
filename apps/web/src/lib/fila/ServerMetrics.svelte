<script lang="ts">
  import { routes } from '@friend-cine/shared';
  import type { z } from 'zod';
  import { onMount } from 'svelte';
  import { apiCall } from '../api';
  import { formatBytes } from '../ui/format';
  import Skeleton from '../ui/Skeleton.svelte';
  import { DB_NAMES, formatPercent, formatUptime, level, percent } from './metrics';

  type Metrics = z.infer<typeof routes.metrics.response>;
  const EVERY_MS = 5000;

  let data = $state<Metrics | null>(null);
  let failed = $state(false);

  async function read() {
    try {
      data = await apiCall('metrics', {});
      failed = false;
    } catch {
      failed = true;
    }
  }
  onMount(() => {
    void read();
    // aba escondida não consulta; ao voltar, lê na hora
    const timer = setInterval(() => document.hidden || void read(), EVERY_MS);
    const onVisible = () => document.hidden || void read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });

  const clock = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR');
  const dateTime = (ms: number) => new Date(ms).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const decimal = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const sys = $derived(data?.system);
  const proc = $derived(data?.process);
  const cpu = $derived(sys ? sys.cpu.usage : 0);
  const mem = $derived(sys ? percent(sys.memory.used, sys.memory.total) : 0);
  const disk = $derived(sys?.disk ? percent(sys.disk.total - sys.disk.free, sys.disk.total) : 0);
  const load = $derived(sys?.loadAvg ? percent(sys.loadAvg[0], sys.cpu.cores) : 0);
  // contra o teto do V8, não contra o heap reservado agora: este vive a 80-95% do usado e só mede o vaivém da coleta de lixo
  const heap = $derived(proc ? percent(proc.heapUsed, proc.heapLimit) : 0);
  const bootedAt = $derived(data ? Date.parse(data.at) - data.system.uptime * 1000 : 0);
  const startedAt = $derived(data ? Date.parse(data.at) - data.process.uptime * 1000 : 0);
</script>

{#snippet card(title: string, value: string, details: string[], bar?: number)}
  <li class="card">
    <h3>{title}</h3>
    <p class="value">{value}</p>
    {#if bar !== undefined}
      <span class="bar" data-level={level(bar)} aria-hidden="true"><span style:width="{bar}%"></span></span>
    {/if}
    {#each details as line, i (i)}<p class="detail">{line}</p>{/each}
  </li>
{/snippet}

<div class="metrics">
  <section class="group" aria-labelledby="m-servidor">
    <header>
      <h2 id="m-servidor">Servidor</h2>
      {#if data}
        <p>{data.system.platform}</p>
        <p class:stale={failed}>
          {failed ? 'Sem resposta. Dados das' : 'Atualizado às'} <time datetime={data.at}>{clock(data.at)}</time>
        </p>
      {/if}
    </header>
    {#if sys}
      <ul class="cards">
        {@render card('Processador', formatPercent(cpu), [`${sys.cpu.cores} núcleos`, sys.cpu.model], cpu)}
        {@render card('Memória', formatPercent(mem), [`${formatBytes(sys.memory.used)} de ${formatBytes(sys.memory.total)}`], mem)}
        {#if sys.disk}
          {@render card('Disco dos dados', formatPercent(disk), [`${formatBytes(sys.disk.free)} livres de ${formatBytes(sys.disk.total)}`], disk)}
        {:else}
          {@render card('Disco dos dados', '—', ['Não deu para ler o disco da pasta de dados'])}
        {/if}
        {#if sys.loadAvg}
          {@render card('Carga média (1 min)', decimal(sys.loadAvg[0]), [`${decimal(sys.loadAvg[1])} em 5 min, ${decimal(sys.loadAvg[2])} em 15 min`, `para ${sys.cpu.cores} núcleos`], load)}
        {:else}
          {@render card('Carga média', '—', ['Este sistema não informa carga média'])}
        {/if}
        {@render card('Ligado há', formatUptime(sys.uptime), [`desde ${dateTime(bootedAt)}`])}
      </ul>
    {:else if failed}
      <p class="alert" role="alert">Não deu para ler as métricas do servidor. Tentando de novo a cada 5 segundos.</p>
    {:else}
      <div class="cards" aria-busy="true" aria-label="Carregando as métricas">
        {#each [0, 1, 2, 3, 4] as i (i)}<Skeleton height="132px" />{/each}
      </div>
    {/if}
  </section>

  {#if proc}
    <section class="group" aria-labelledby="m-api">
      <header>
        <h2 id="m-api">API</h2>
        <p>O processo que serve o site</p>
      </header>
      <ul class="cards">
        {@render card('Ligada há', formatUptime(proc.uptime), [`desde ${dateTime(startedAt)}`])}
        {@render card('Memória do processo', formatBytes(proc.rss), [`heap: ${formatBytes(proc.heapUsed)} de ${formatBytes(proc.heapLimit)} (limite)`], heap)}
        {@render card('Tarefas em andamento', String(proc.jobs.running), [proc.jobs.queued === 1 ? '1 esperando a vez' : `${proc.jobs.queued} esperando a vez`])}
        {@render card('Banco', DB_NAMES[proc.dbDriver], [proc.hwEncoder ? `vídeo na GPU (${proc.hwEncoder})` : 'vídeo na CPU'])}
        {@render card('Versão', proc.version, [`Node ${proc.node}`])}
      </ul>
    </section>
  {/if}
</div>

<style>
  .metrics {
    margin-top: 48px;
  }
  /* mesma grade das raias da fila: título à esquerda, conteúdo à direita */
  .group {
    display: grid;
    grid-template-columns: 170px 1fr;
    column-gap: 32px;
    padding-block: 24px;
    border-top: 1px solid var(--line);
  }
  header p {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  header p + p {
    margin-top: 4px;
  }
  .stale {
    color: var(--warn);
  }
  time {
    font-variant-numeric: tabular-nums;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    padding: 16px 18px 18px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  h3 {
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .value {
    font-size: var(--text-2xl);
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .bar {
    display: block;
    height: 4px;
    margin: 6px 0 4px;
    border-radius: 2px;
    background: var(--raised);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--ok);
    transition: width 0.6s var(--ease);
  }
  .bar[data-level='warn'] span {
    background: var(--warn);
  }
  .bar[data-level='bad'] span {
    background: var(--bad);
  }
  .detail {
    color: var(--muted);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
  .alert {
    color: var(--bad);
  }
  @media (prefers-reduced-motion: reduce) {
    .bar span {
      transition: none;
    }
  }
  @media (max-width: 800px) {
    .group {
      grid-template-columns: 1fr;
      row-gap: 12px;
    }
    .cards {
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 8px;
    }
    .card {
      padding: 14px;
    }
    .value {
      font-size: var(--text-xl);
    }
  }
</style>
