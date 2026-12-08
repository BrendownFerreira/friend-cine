<script lang="ts">
  import { formatBytes } from '../ui/format';
  import Skeleton from '../ui/Skeleton.svelte';
  import { DB_NAMES, formatPercent, formatUptime, level, percent, spanOf, type Sample } from './metrics';
  import { machineParts, type MetricsPoll } from './metrics-poll.svelte';
  import Spark from './Spark.svelte';

  let { poll }: { poll: MetricsPoll['state'] } = $props();

  const clock = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR');
  const dateTime = (ms: number) => new Date(ms).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const decimal = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const data = $derived(poll.data);
  const sys = $derived(data?.system);
  const proc = $derived(data?.process);
  const parts = $derived(data ? machineParts(data) : null);
  // contra o teto do V8, não contra o heap reservado agora: este vive a 80-95% do usado e só mede o vaivém da coleta de lixo
  const heap = $derived(proc ? percent(proc.heapUsed, proc.heapLimit) : 0);
  const now = $derived(data ? Date.parse(data.at) : 0);
  const bootedAt = $derived(data ? now - data.system.uptime * 1000 : 0);
  const startedAt = $derived(data ? now - data.process.uptime * 1000 : 0);
  // "nos últimos N min" diz o que o gráfico cobre de fato: logo ao abrir a tela, menos que a janela de 5 min
  const minutes = $derived(Math.round(spanOf(poll.history, now) / 60_000));
  const peak = (key: keyof Omit<Sample, 'at'>, of = '') =>
    poll.history.length > 1
      ? `pico de ${formatPercent(Math.max(...poll.history.map((s) => s[key])))}${of} ${minutes <= 1 ? 'no último minuto' : `nos últimos ${minutes} min`}`
      : 'juntando as primeiras leituras';
</script>

{#snippet bar(p: number)}
  <span class="bar" data-level={level(p)} aria-hidden="true">
    <span class="mark" style:left="75%"></span><span class="mark" style:left="90%"></span>
    <span class="fill" style:width="{p}%"></span>
  </span>
{/snippet}

<section id="saude" class="health" aria-labelledby="m-saude">
  <header class="head">
    <h2 id="m-saude">Saúde do servidor</h2>
    {#if data}
      <p class="stamp" class:stale={poll.failed}>
        <span class="dot" aria-hidden="true"></span>
        <span>{poll.failed ? 'Sem resposta. Dados das' : 'Atualizado às'} <time datetime={data.at}>{clock(data.at)}</time></span>
      </p>
    {/if}
  </header>

  {#if sys && proc && parts}
    <div class="panel">
      <section class="band" aria-labelledby="m-maquina">
        <header>
          <h3 id="m-maquina">Máquina</h3>
          <p>{sys.platform}, ligada há {formatUptime(sys.uptime)} <span class="since">(desde {dateTime(bootedAt)})</span></p>
        </header>
        <ul class="cells">
          <li class="cell">
            <h4>Processador</h4>
            <p class="value" data-level={level(parts.cpu)}>{formatPercent(parts.cpu)}</p>
            <Spark history={poll.history} key="cpu" {now} />
            <p class="detail">{peak('cpu')}</p>
            <p class="detail">{sys.cpu.cores} núcleos, {sys.cpu.model}</p>
          </li>
          <li class="cell">
            <h4>Memória</h4>
            <p class="value" data-level={level(parts.mem)}>{formatPercent(parts.mem)}</p>
            <Spark history={poll.history} key="mem" {now} />
            <p class="detail">{peak('mem')}</p>
            <p class="detail">{formatBytes(sys.memory.used)} de {formatBytes(sys.memory.total)}</p>
          </li>
          <li class="cell">
            <h4>Carga média</h4>
            {#if sys.loadAvg && parts.load !== null}
              <p class="value" data-level={level(parts.load)}>{decimal(sys.loadAvg[0])}<span class="unit">em 1 min</span></p>
              <Spark history={poll.history} key="load" {now} />
              <p class="detail">{peak('load', ` dos ${sys.cpu.cores} núcleos`)}</p>
              <p class="detail">{decimal(sys.loadAvg[1])} em 5 min, {decimal(sys.loadAvg[2])} em 15 min</p>
            {:else}
              <p class="value">—</p>
              <p class="detail">Este sistema não informa carga média.</p>
            {/if}
          </li>
          <li class="cell">
            <h4>Disco dos dados</h4>
            {#if sys.disk && parts.disk !== null}
              <p class="value" data-level={level(parts.disk)}>{formatPercent(parts.disk)}<span class="unit">usado</span></p>
              {@render bar(parts.disk)}
              <p class="detail">{formatBytes(sys.disk.free)} livres de {formatBytes(sys.disk.total)}</p>
            {:else}
              <p class="value">—</p>
              <p class="detail">Não deu para ler o disco da pasta de dados.</p>
            {/if}
          </li>
        </ul>
      </section>

      <section class="band" aria-labelledby="m-api">
        <header>
          <h3 id="m-api">API</h3>
          <p>O processo que serve o site, ligado há {formatUptime(proc.uptime)} <span class="since">(desde {dateTime(startedAt)})</span></p>
        </header>
        <ul class="cells">
          <li class="cell">
            <h4>Memória do processo</h4>
            <p class="value">{formatBytes(proc.rss)}</p>
            {@render bar(heap)}
            <p class="detail">heap: {formatBytes(proc.heapUsed)} de {formatBytes(proc.heapLimit)} (limite)</p>
          </li>
          <li class="cell">
            <h4>Tarefas</h4>
            <p class="value">{proc.jobs.running}<span class="unit">em andamento</span></p>
            <p class="detail">{proc.jobs.queued === 1 ? '1 esperando a vez' : `${proc.jobs.queued} esperando a vez`}</p>
          </li>
          <li class="cell">
            <h4>Banco e vídeo</h4>
            <p class="value text">{DB_NAMES[proc.dbDriver]}</p>
            <p class="detail">{proc.hwEncoder ? `vídeo na GPU (${proc.hwEncoder})` : 'vídeo na CPU'}</p>
          </li>
          <li class="cell">
            <h4>Versão</h4>
            <p class="value text">{proc.version}</p>
            <p class="detail">Node {proc.node}</p>
          </li>
        </ul>
      </section>
    </div>
  {:else if poll.failed}
    <p class="alert" role="alert">Não deu para ler as métricas do servidor. Tentando de novo a cada 5 segundos.</p>
  {:else}
    <div class="panel loading" aria-busy="true" aria-label="Carregando as métricas">
      {#each [0, 1] as i (i)}<Skeleton height="188px" />{/each}
    </div>
  {/if}
</section>

<style>
  .health {
    scroll-margin-top: calc(var(--header-h) + 16px);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 16px;
    margin-bottom: 16px;
  }
  .stamp {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background: var(--ok);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent);
  }
  .stale {
    color: var(--warn);
  }
  .stale .dot {
    background: var(--warn);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--warn) 22%, transparent);
  }
  time {
    font-variant-numeric: tabular-nums;
  }

  /* um painel só; as células se separam por fio (o fundo da grade aparece no vão de 1px) */
  .panel {
    display: grid;
    gap: 16px;
    container-type: inline-size;
  }
  .band {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .band > header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 16px;
    padding: 14px 20px;
    border-bottom: 1px solid var(--line);
  }
  .band > header p {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  h3 {
    font-size: var(--text-md);
  }
  .cells {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
    background: var(--line);
  }
  .cell {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding: 18px 20px 20px;
    background: var(--surface);
  }
  h4 {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .value {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 8px;
    font-size: var(--text-3xl);
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.03em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  /* nome em vez de número: menor, para "3.0.0-beta" não quebrar em duas linhas grandes */
  .value.text {
    font-size: var(--text-xl);
    letter-spacing: -0.01em;
    line-height: 1.2;
  }
  .value[data-level='warn'] {
    color: var(--warn);
  }
  .value[data-level='bad'] {
    color: var(--bad);
  }
  .unit {
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 500;
    letter-spacing: 0;
  }
  .detail {
    color: var(--muted);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
  .detail:first-of-type {
    margin-top: auto;
  }
  .since {
    white-space: nowrap;
  }

  .bar {
    position: relative;
    display: block;
    height: 8px;
    margin: 20px 0 20px;
    border-radius: var(--radius-pill);
    background: var(--raised);
    --tone: var(--ok);
  }
  .bar[data-level='warn'] {
    --tone: var(--warn);
  }
  .bar[data-level='bad'] {
    --tone: var(--bad);
  }
  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--tone);
    transition: width 0.6s var(--ease);
  }
  /* marcas das faixas de atenção (75%) e crítica (90%) */
  .mark {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 1px;
    background: var(--muted);
    opacity: 0.45;
  }
  .alert {
    color: var(--bad);
  }
  .loading {
    gap: 16px;
  }

  @container (max-width: 900px) {
    .cells {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @container (max-width: 420px) {
    .cell {
      padding: 14px 14px 16px;
    }
    .value {
      font-size: var(--text-2xl);
    }
    .band > header {
      padding: 12px 14px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .fill {
      transition: none;
    }
  }
</style>
