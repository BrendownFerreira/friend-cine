<script lang="ts">
  import type { Job, JobResource } from '@friend-cine/shared';
  import { onDestroy, onMount, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { ApiClientError, apiCall } from '../../lib/api';
  import DiskStrip from '../../lib/fila/DiskStrip.svelte';
  import JobRow from '../../lib/fila/JobRow.svelte';
  import { createJobsStore, loadJobs } from '../../lib/fila/jobs-store';
  import { formatPercent, health } from '../../lib/fila/metrics';
  import { createMetricsPoll, machineParts } from '../../lib/fila/metrics-poll.svelte';
  import ResourceLane from '../../lib/fila/ResourceLane.svelte';
  import ServerMetrics from '../../lib/fila/ServerMetrics.svelte';
  import { jobsSocket } from '../../lib/socket-jobs';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../lib/ui/Skeleton.svelte';

  const store = createJobsStore({ socket: jobsSocket(), load: loadJobs });
  const { jobs, loading, error } = store;
  onDestroy(store.destroy);

  const metrics = createMetricsPoll();
  onMount(metrics.start);

  // faixa de disco baixo: é aviso, então falha de leitura não mostra nada
  let disk = $state<{ free: number | null; reserve: number } | null>(null);
  async function readDisk() {
    try {
      disk = await apiCall('getDisk', {});
    } catch {
      disk = null;
    }
  }
  onMount(() => {
    void readDisk();
    const timer = setInterval(() => document.hidden || void readDisk(), 30_000);
    return () => clearInterval(timer);
  });
  // a lista mudou de jobs ou de estado (não a cada progresso): o disco pode ter mudado junto
  const jobsKey = $derived($jobs.map((j) => `${j.id}:${j.state}`).join());
  let firstLoad = true;
  $effect(() => {
    void jobsKey;
    if (firstLoad) firstLoad = false;
    else void readDisk();
  });

  const lanes: { id: JobResource; name: string }[] = [
    { id: 'gpu', name: 'GPU' },
    { id: 'cpu', name: 'CPU' },
    { id: 'io', name: 'Disco' },
  ];
  const newest = (a: Job, b: Job) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt);
  const active = $derived($jobs.filter((j) => j.state === 'queued' || j.state === 'running'));
  const failed = $derived($jobs.filter((j) => j.state === 'failed').toSorted(newest));
  const finished = $derived(
    $jobs
      .filter((j) => j.state === 'done' || j.state === 'canceled')
      .toSorted(newest)
      .slice(0, 10),
  );
  const nothing = $derived(active.length === 0 && failed.length === 0 && finished.length === 0);

  // a frase do topo: o que importa agora, em uma linha
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const pulse = $derived.by(() => {
    const running = active.filter((j) => j.state === 'running').length;
    const queued = active.length - running;
    const parts = [
      running ? plural(running, 'tarefa em andamento', 'tarefas em andamento') : '',
      queued ? plural(queued, 'esperando a vez', 'esperando a vez') : '',
      failed.length ? plural(failed.length, 'falhou', 'falharam') : '',
    ].filter(Boolean);
    return parts.length ? `${parts.join(', ')}.` : 'Nada em andamento agora.';
  });

  // saúde do servidor de relance, ao lado do título; o painel completo fica no fim da página
  const names = { cpu: 'processador', mem: 'memória', load: 'carga', disk: 'disco' } as const;
  const vital = $derived.by(() => {
    const m = metrics.state.data;
    if (!m) return metrics.state.failed ? { level: 'bad' as const, text: 'Servidor sem resposta' } : null;
    const p = machineParts(m);
    const h = health((Object.keys(names) as (keyof typeof names)[]).map((k) => ({ name: names[k], p: p[k] })));
    if (metrics.state.failed) return { level: 'warn' as const, text: 'Servidor sem resposta agora' };
    if (!h.worst) return { level: 'ok' as const, text: 'Servidor tranquilo' };
    return { level: h.level, text: `${h.level === 'bad' ? 'Servidor no limite' : 'Servidor sob carga'}: ${h.worst.name} em ${formatPercent(h.worst.p)}` };
  });

  // cancelar: pede confirmação num diálogo; ao fechar, o foco volta a quem abriu
  let dialog: HTMLDialogElement | undefined = $state();
  let target = $state<Job | null>(null);
  let opener: HTMLElement | null = null;
  let openerTop = 0;
  let actionError = $state('');
  let busy = $state(false);
  const retrying = new SvelteSet<number>();

  function askCancel(job: Job, from: HTMLElement) {
    target = job;
    opener = from;
    openerTop = from.getBoundingClientRect().top;
    actionError = '';
    dialog?.showModal();
  }
  // o botão sumiu (a tarefa saiu da lista): o foco vai ao botão focável mais próximo de onde ele estava
  function nearestFocusable(top: number) {
    const items = [...document.querySelectorAll<HTMLElement>('main a[href], main button:not([disabled])')];
    const dist = (el: HTMLElement) => Math.abs(el.getBoundingClientRect().top - top);
    return items.sort((a, b) => dist(a) - dist(b))[0];
  }
  async function closeDialog() {
    dialog?.close();
    target = null;
    actionError = '';
    await tick();
    if (opener?.isConnected) opener.focus();
    else nearestFocusable(openerTop)?.focus();
  }
  $effect(() => {
    dialog?.addEventListener('nav:close', closeDialog);
    return () => dialog?.removeEventListener('nav:close', closeDialog);
  });
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');

  async function confirmCancel() {
    if (!target || busy) return;
    busy = true;
    try {
      await apiCall('cancelJob', { params: { id: target.id } });
      await store.reload();
      await closeDialog();
    } catch (e) {
      actionError = message(e);
    } finally {
      busy = false;
    }
  }
  async function retry(job: Job) {
    retrying.add(job.id);
    actionError = '';
    try {
      await apiCall('retryJob', { params: { id: job.id } });
      await store.reload();
    } catch (e) {
      actionError = message(e);
    } finally {
      retrying.delete(job.id);
    }
  }
</script>

<svelte:head><title>Fila | Friend Cine</title></svelte:head>

<div class="page-top page-x wrap">
  <header class="top">
    <div>
      <h1>Fila</h1>
      <p class="pulse" aria-live="polite">{$loading ? 'Lendo a fila…' : pulse}</p>
    </div>
    {#if vital}
      <a class="vital" href="#saude" data-level={vital.level}><span class="dot" aria-hidden="true"></span>{vital.text}</a>
    {/if}
  </header>

  <DiskStrip free={disk?.free ?? null} reserve={disk?.reserve ?? 0} />

  {#if actionError && !target}<p class="alert" role="alert">{actionError}</p>{/if}

  {#if $loading}
    <div class="loading" aria-busy="true" aria-label="Carregando a fila">
      {#each [0, 1, 2] as i (i)}<Skeleton height="72px" />{/each}
    </div>
  {:else if $error && $jobs.length === 0}
    <ErrorState message={$error} onretry={store.reload} />
  {:else}
    {#if $error}<p class="alert" role="alert">{$error} Os dados abaixo podem estar desatualizados.</p>{/if}
    {#if nothing}
      <EmptyState icon="queue" title="A fila está vazia" text="Quando um arquivo for classificado ou uma versão for ativada no editor, as tarefas aparecem aqui." />
    {:else}
      {#if failed.length}
        <section class="block attention" aria-labelledby="falhas">
          <header class="block-head">
            <h2 id="falhas">{failed.length === 1 ? 'Uma tarefa falhou' : `${failed.length} tarefas falharam`}</h2>
            <p>Leia o erro e peça de novo. Se voltar a falhar, o arquivo de origem pode estar com problema.</p>
          </header>
          <ul class="list">
            {#each failed as job (job.id)}<JobRow {job} onretry={retry} retrying={retrying.has(job.id)} />{/each}
          </ul>
        </section>
      {/if}

      <section class="block" aria-labelledby="agora">
        <header class="block-head">
          <h2 id="agora">Agora</h2>
          <p>Cada recurso faz uma tarefa por vez; as outras esperam na ordem em que chegaram.</p>
        </header>
        {#if active.length}
          <div class="lanes">
            {#each lanes as lane (lane.id)}
              <ResourceLane id={lane.id} name={lane.name} jobs={active.filter((j) => j.resource === lane.id)} oncancel={askCancel} />
            {/each}
          </div>
        {:else}
          <p class="calm">GPU, CPU e disco estão livres. Nada esperando a vez.</p>
        {/if}
      </section>

      {#if finished.length}
        <section class="block" aria-labelledby="terminadas">
          <header class="block-head">
            <h2 id="terminadas">Terminadas há pouco</h2>
          </header>
          <ul class="list">
            {#each finished as job (job.id)}<JobRow {job} onretry={retry} retrying={retrying.has(job.id)} />{/each}
          </ul>
        </section>
      {/if}
    {/if}
  {/if}

  <ServerMetrics poll={metrics.state} />
</div>

<dialog bind:this={dialog} aria-labelledby="cancel-title" data-nav-layer oncancel={(e) => (e.preventDefault(), closeDialog())}>
  <h2 id="cancel-title">Cancelar esta tarefa?</h2>
  {#if target}<p class="what">{target.label}</p>{/if}
  <p>O que já foi feito é descartado. Você pode pedir de novo depois, em Tentar de novo.</p>
  {#if actionError}<p class="alert" role="alert">{actionError}</p>{/if}
  <div class="actions">
    <Button variant="ghost" onclick={closeDialog}>Voltar</Button>
    <Button variant="primary" loading={busy} onclick={confirmCancel}>Cancelar tarefa</Button>
  </div>
</dialog>

<style>
  /* largura toda até 1440px de conteúdo; acima disso, centralizado */
  .wrap {
    max-width: calc(1440px + var(--gutter-start) + var(--gutter-end));
    margin-inline: auto;
    padding-bottom: 96px;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px 24px;
    margin-bottom: 28px;
  }
  .pulse {
    margin-top: 8px;
    color: var(--muted);
    font-size: var(--text-lg);
  }
  .vital {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font-size: var(--text-ui);
    font-weight: 600;
    text-decoration: none;
    --tone: var(--ok);
  }
  .vital[data-level='warn'] {
    --tone: var(--warn);
  }
  .vital[data-level='bad'] {
    --tone: var(--bad);
  }
  .vital:not([data-level='ok']) {
    border-color: color-mix(in srgb, var(--tone) 45%, transparent);
    background: color-mix(in srgb, var(--tone) 10%, var(--surface));
  }
  .vital:hover {
    background: var(--raised);
  }
  .vital:focus-visible {
    box-shadow: var(--focus-ring);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background: var(--tone);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--tone) 22%, transparent);
  }
  .loading {
    display: grid;
    gap: 16px;
    margin-bottom: 48px;
  }

  .block {
    margin-bottom: 48px;
  }
  .block-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 16px;
    margin-bottom: 12px;
  }
  .block-head p {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  /* o que travou vem primeiro, num quadro tingido de erro */
  .attention {
    padding: 20px 24px 8px;
    border: 1px solid color-mix(in srgb, var(--bad) 40%, transparent);
    border-radius: var(--radius-lg);
    background: color-mix(in srgb, var(--bad) 7%, var(--surface));
  }
  .attention h2 {
    color: var(--bad);
  }
  .list {
    margin: 0;
    padding: 0;
    container-type: inline-size;
  }
  .list :global(.job) {
    grid-template-columns: 1fr auto;
  }
  .list :global(.pos) {
    display: none;
  }
  .list :global(.act) {
    grid-column: 2;
    margin-right: 0;
  }
  /* coluna estreita: "Tentar de novo" é um botão com borda; desce para baixo do texto em vez de espremer o nome */
  @container (max-width: 520px) {
    .list :global(.act) {
      grid-column: 1 / -1;
      grid-row: auto;
      justify-self: start;
      margin-top: 8px;
    }
  }
  .list :global(.act:empty) {
    display: none;
  }
  .list :global(.job:first-child) {
    border-top: 0;
  }
  .attention .list :global(.job) {
    border-top-color: color-mix(in srgb, var(--bad) 22%, var(--line));
  }
  .lanes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 32px;
    align-items: start;
  }
  .calm {
    padding: 20px 0;
    border-top: 1px solid var(--line);
    color: var(--muted);
  }
  @media (max-width: 1099px) {
    .lanes {
      grid-template-columns: 1fr;
      gap: 24px;
    }
  }
  @media (max-width: 600px) {
    .attention {
      padding: 16px 16px 4px;
    }
    .pulse {
      font-size: var(--text-md);
    }
  }

  .alert {
    margin-bottom: 16px;
    color: var(--bad);
  }
  dialog {
    width: min(440px, calc(100vw - 32px));
    padding: 28px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-modal);
  }
  dialog::backdrop {
    background: rgb(5 8 14 / 0.72);
    backdrop-filter: blur(6px);
  }
  dialog h2 {
    font-size: var(--text-2xl);
    font-weight: 800;
  }
  .what {
    margin: 8px 0;
    font-weight: 600;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 20px;
  }
</style>
