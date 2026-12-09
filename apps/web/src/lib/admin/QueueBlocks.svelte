<script lang="ts">
  import type { Job } from '@friend-cine/shared';
  import { onDestroy } from 'svelte';
  import { createJobsStore, loadJobs } from '../fila/jobs-store';
  import { jobsSocket } from '../socket-jobs';
  import { formatRelative } from '../ui/format';
  import Block from './Block.svelte';

  // a mesma lista ao vivo da Fila: um socket só alimenta o resumo e as falhas
  const store = createJobsStore({ socket: jobsSocket(), load: loadJobs });
  const { jobs, loading, error } = store;
  onDestroy(store.destroy);

  const running = $derived($jobs.filter((j) => j.state === 'running').length);
  const queued = $derived($jobs.filter((j) => j.state === 'queued').length);
  const failed = $derived($jobs.filter((j) => j.state === 'failed').toSorted((a: Job, b: Job) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt)));
  const failing = $derived(!$loading && !$error && failed.length > 0);
  // erro só vale como tela de erro quando não há nada para mostrar; com dados, eles ficam
  const err = $derived($jobs.length === 0 ? $error : '');
</script>

<Block id="b-fila" title="Fila" href="/admin/fila" linkLabel="Abrir a Fila" loading={$loading} error={err} onretry={store.reload}>
  <dl class="stats">
    <div><dt>Em andamento</dt><dd class="tabular">{running}</dd></div>
    <div><dt>Na vez</dt><dd class="tabular">{queued}</dd></div>
    <div class:bad={failed.length > 0}><dt>Falhas</dt><dd class="tabular">{failed.length}</dd></div>
  </dl>
</Block>

<Block id="b-falhas" title="Falhas recentes" href="/admin/fila" linkLabel="Ver na Fila" tone={failing ? 'bad' : undefined} loading={$loading} error={err} empty={failed.length === 0 ? 'Nenhuma tarefa falhou.' : ''} onretry={store.reload}>
  <ul class="list">
    {#each failed.slice(0, 5) as job (job.id)}
      <li>
        <p class="what">{job.label}</p>
        <p class="meta">{job.error ?? 'Sem detalhe do erro.'} · <time datetime={job.finishedAt ?? job.updatedAt}>{formatRelative(job.finishedAt ?? job.updatedAt)}</time></p>
      </li>
    {/each}
  </ul>
</Block>

<style>
  .stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    margin: 0;
  }
  .stats div {
    padding: 10px 12px;
    border-radius: var(--radius);
    background: var(--raised);
  }
  dt {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  dd {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: 700;
  }
  .bad dd {
    color: var(--bad);
  }
  .list {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .what {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .meta {
    color: var(--muted);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
</style>
