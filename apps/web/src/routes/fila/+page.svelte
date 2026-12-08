<script lang="ts">
  import type { Job, JobResource } from '@friend-cine/shared';
  import { onDestroy, onMount, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { ApiClientError, apiCall } from '../../lib/api';
  import DiskStrip from '../../lib/fila/DiskStrip.svelte';
  import JobRow from '../../lib/fila/JobRow.svelte';
  import { createJobsStore, loadJobs } from '../../lib/fila/jobs-store';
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
  const recent = $derived(
    $jobs
      .filter((j) => j.state === 'done' || j.state === 'failed' || j.state === 'canceled')
      .toSorted((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt))
      .slice(0, 12),
  );
  const hasActive = $derived($jobs.some((j) => j.state === 'queued' || j.state === 'running'));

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
  <h1>Fila</h1>
  <p class="lede">O que o servidor está preparando agora e o que espera a vez. Atualiza sozinha.</p>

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
    {#if !hasActive && recent.length === 0}
      <EmptyState icon="queue" title="A fila está vazia" text="Quando um arquivo for classificado ou uma versão for ativada no editor, as tarefas aparecem aqui." />
    {:else}
      <div class="board">
        <div class="lanes">
          {#each lanes as lane (lane.id)}
            <ResourceLane id={lane.id} name={lane.name} jobs={$jobs.filter((j) => j.resource === lane.id && (j.state === 'queued' || j.state === 'running'))} oncancel={askCancel} />
          {/each}
        </div>

        <section class="recent" aria-labelledby="recentes">
          <h2 id="recentes">Concluídos e falhos recentes</h2>
          {#if recent.length}
            <ul>
              {#each recent as job (job.id)}<JobRow {job} onretry={retry} retrying={retrying.has(job.id)} />{/each}
            </ul>
          {:else}
            <p class="none">Nada terminou ainda.</p>
          {/if}
        </section>
      </div>
    {/if}
  {/if}

  <ServerMetrics />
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
  .wrap {
    padding-bottom: 96px;
  }
  /* tela larga: o que roda agora e o que já terminou lado a lado */
  @media (min-width: 1400px) {
    .board {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(380px, 34%);
      gap: 48px;
      align-items: start;
    }
  }
  .lede {
    margin: 8px 0 32px;
    color: var(--muted);
  }
  .loading {
    display: grid;
    gap: 16px;
  }
  .recent {
    padding-top: 24px;
    border-top: 1px solid var(--line);
  }
  .recent ul {
    margin: 4px 0 0;
    padding: 0;
  }
  .recent :global(.job) {
    grid-template-columns: 1fr auto;
  }
  .recent :global(.pos) {
    display: none;
  }
  .recent :global(.act) {
    grid-column: 2;
  }
  .recent :global(.job:first-child) {
    border-top: 0;
  }
  .none {
    margin-top: 12px;
    color: var(--muted);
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
