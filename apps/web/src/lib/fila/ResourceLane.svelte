<script lang="ts">
  import type { Job } from '@friend-cine/shared';
  import JobRow from './JobRow.svelte';

  type Props = { id: string; name: string; jobs: Job[]; oncancel: (job: Job, opener: HTMLElement) => void };
  let { id, name, jobs, oncancel }: Props = $props();

  const running = $derived(jobs.filter((j) => j.state === 'running'));
  const queued = $derived(jobs.filter((j) => j.state === 'queued').toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id));
  const summary = $derived(
    jobs.length === 0
      ? 'Livre'
      : [running.length ? `${running.length} em andamento` : '', queued.length ? `${queued.length} esperando` : ''].filter(Boolean).join(', '),
  );
</script>

<section class="lane" class:idle={jobs.length === 0} aria-labelledby="lane-{id}">
  <header>
    <h3 id="lane-{id}">{name}</h3>
    <p>{summary}</p>
  </header>
  {#if jobs.length}
    <ul>
      {#each running as job (job.id)}<JobRow {job} {oncancel} />{/each}
      {#each queued as job, i (job.id)}<JobRow {job} position={i + 1} {oncancel} />{/each}
    </ul>
  {/if}
</section>

<style>
  .lane {
    min-width: 0;
    padding: 16px 0 4px;
    border-top: 2px solid var(--info);
  }
  .idle {
    border-top-color: var(--line);
  }
  header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
  h3 {
    font-size: var(--text-lg);
  }
  header p {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .idle h3 {
    color: var(--muted);
  }
  ul {
    margin: 8px 0 0;
    padding: 0;
    container-type: inline-size;
  }
  ul :global(.job:first-child) {
    border-top: 0;
  }
  /* o que roda agora se destaca do que espera a vez */
  ul :global(.job[data-state='running']) {
    margin-bottom: 6px;
    padding: 14px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--raised);
  }
  ul :global(.job[data-state='running'] + .job) {
    border-top: 0;
  }
</style>
