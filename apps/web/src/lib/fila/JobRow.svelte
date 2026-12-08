<script lang="ts">
  import type { Job } from '@friend-cine/shared';
  import Button from '../ui/Button.svelte';
  import { versionStateText } from '../titulo/playable-state';
  import { formatDuration, formatRelative } from '../ui/format';

  type Props = { job: Job; position?: number; oncancel?: (job: Job, opener: HTMLElement) => void; onretry?: (job: Job) => void; retrying?: boolean };
  let { job, position, oncancel, onretry, retrying = false }: Props = $props();

  const kinds = { probe: 'Análise', video: 'Vídeo', audio: 'Áudio', subtitle: 'Legenda', thumbnails: 'Miniaturas', preview: 'Prévia' } as const;
  const states = { queued: versionStateText.queued, running: versionStateText.processing, done: versionStateText.ready, failed: versionStateText.failed, canceled: 'Cancelada' } as const;
  const remaining = (s: number) => {
    const t = formatDuration(s);
    return `${/^1 (s|min|h)$/.test(t) ? 'falta' : 'faltam'} ${t}`;
  };
  const percent = $derived(Math.round(job.progress * 100));
  const active = $derived(job.state === 'queued' || job.state === 'running');
  const meta = $derived(
    job.state === 'running'
      ? [kinds[job.kind], job.fps ? `${Math.round(job.fps)} quadros por segundo` : '', job.etaSeconds != null ? remaining(job.etaSeconds) : ''].filter(Boolean)
      : job.state === 'queued'
        ? [kinds[job.kind], 'aguardando a vez']
        : [kinds[job.kind], job.finishedAt ? formatRelative(job.finishedAt) : ''].filter(Boolean),
  );
</script>

<li class="job" data-state={job.state}>
  <span class="pos tabular" aria-hidden="true">{position ?? ''}</span>
  <div class="main">
    <p class="label">{job.label}</p>
    <p class="meta">
      {#if !active}<span class="state">{states[job.state]}</span>{/if}
      {meta.join(', ')}
    </p>
    {#if job.state === 'failed' && job.error}<p class="err">{job.error}</p>{/if}
    {#if job.state === 'running'}
      <div class="bar" role="progressbar" aria-label={`Progresso de ${job.label}`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
        <span style:width="{percent}%"></span>
      </div>
    {/if}
  </div>
  {#if job.state === 'running'}<span class="pct tabular">{percent}%</span>{/if}
  <div class="act">
    {#if active && oncancel}
      <Button variant="ghost" aria-label={`Cancelar ${job.label}`} onclick={(e) => oncancel(job, e.currentTarget as HTMLElement)}>Cancelar</Button>
    {:else if (job.state === 'failed' || job.state === 'canceled') && onretry}
      <Button icon="refresh" loading={retrying} aria-label={`Tentar de novo: ${job.label}`} onclick={() => onretry(job)}>Tentar de novo</Button>
    {/if}
  </div>
</li>

<style>
  .job {
    display: grid;
    grid-template-columns: 28px 1fr auto auto;
    align-items: center;
    column-gap: 12px;
    padding: 14px 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  .pos {
    color: var(--muted);
    font-size: var(--text-sm);
    text-align: right;
  }
  .main {
    min-width: 0;
  }
  .label {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .meta {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .state {
    font-weight: 600;
    color: var(--text);
  }
  [data-state='done'] .state {
    color: var(--ok);
  }
  [data-state='failed'] .state {
    color: var(--bad);
  }
  .err {
    margin-top: 2px;
    color: var(--bad);
    font-size: var(--text-sm);
  }
  .bar {
    height: 6px;
    margin-top: 10px;
    border-radius: 3px;
    background: var(--raised);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: var(--info);
    transition: width 0.9s linear;
  }
  .pct {
    min-width: 3.2ch;
    font-size: var(--text-lg);
    font-weight: 700;
    text-align: right;
  }
  .act {
    grid-column: 4;
    grid-row: 1;
  }
  /* coluna estreita (celular ou raia no quadro largo): o texto e a barra ganham a largura toda, o percentual fica na ponta da barra e o botão no alto, junto do nome */
  @container (max-width: 520px) {
    .job {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: start;
    }
    .pos {
      display: none;
    }
    .main {
      display: contents;
    }
    .label {
      grid-column: 1;
      grid-row: 1;
      align-self: center;
    }
    .meta,
    .err {
      grid-column: 1 / -1;
    }
    .bar {
      grid-column: 1;
      grid-row: 4;
      align-self: center;
      margin-top: 10px;
    }
    .pct {
      grid-column: 2;
      grid-row: 4;
      align-self: center;
      margin-top: 10px;
      font-size: var(--text-md);
    }
    .act {
      grid-column: 2;
      grid-row: 1;
      align-self: center;
      margin-right: -12px;
    }
  }
</style>
