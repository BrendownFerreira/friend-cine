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

<section class="lane" aria-labelledby="lane-{id}">
  <header>
    <h2 id="lane-{id}">{name}</h2>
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
  ul {
    margin: -14px 0 0;
    padding: 0;
  }
  ul :global(.job:first-child) {
    border-top: 0;
  }
  @media (max-width: 800px) {
    .lane {
      grid-template-columns: 1fr;
      row-gap: 4px;
    }
    ul {
      margin-top: 0;
    }
  }
</style>
