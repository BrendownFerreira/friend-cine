<script lang="ts">
  import type { EpisodeListItem } from '@friend-cine/shared';
  import Button from '../ui/Button.svelte';
  import { formatDuration } from '../ui/format';
  import { watchState } from './playable-state';

  // shortcut: o contrato não traz duração por episódio; usa a duração do título (em minutos) como estimativa
  type Props = { episodes: EpisodeListItem[]; runtime: number | null; onwatch: (episode: EpisodeListItem, trigger: HTMLElement) => void };
  let { episodes, runtime, onwatch }: Props = $props();

  const states = {
    ready: { text: 'Pronto', tone: 'ok' },
    queued: { text: 'Em preparo', tone: 'info' },
    processing: { text: 'Em preparo', tone: 'info' },
    failed: { text: 'Falhou', tone: 'bad' },
    off: { text: 'Sem versão', tone: 'off' },
  } as const;
  const stateOf = (e: EpisodeListItem) => states[e.state ?? 'off'];
  let broken = $state<number[]>([]);
</script>

<ol class="list">
  {#each episodes as e (e.id)}
    {@const watch = watchState({ originalState: e.playableId ? e.state : null })}
    {@const state = stateOf(e)}
    <li class="row">
      <div class="still">
        {#if e.stillUrl && !broken.includes(e.id)}
          <img src={e.stillUrl} alt="" loading="lazy" onerror={() => (broken = [...broken, e.id])} />
        {:else}
          <span class="fallback">{e.number}</span>
        {/if}
      </div>
      <div class="text">
        <h3><span class="num">{e.number}</span> {e.name ?? `Episódio ${e.number}`}</h3>
        <p class="meta">
          {#if runtime}<span>{formatDuration(runtime * 60)}</span>{/if}
          <span class="state {state.tone}">{state.text}</span>
        </p>
        {#if e.overview}<p class="overview">{e.overview}</p>{/if}
      </div>
      <div class="action">
        <Button variant="secondary" icon="play" disabled={!watch.canWatch} aria-label={`Assistir junto: episódio ${e.number}`} onclick={(ev) => onwatch(e, ev.currentTarget as HTMLElement)}>Assistir junto</Button>
        {#if watch.reason}<p class="why">{watch.reason}</p>{/if}
      </div>
    </li>
  {/each}
</ol>

<style>
  .list {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: grid;
    grid-template-columns: 124px 1fr;
    gap: 12px 16px;
    align-items: center;
    padding: 16px 0;
    border-top: 1px solid var(--line);
  }
  .still {
    position: relative;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-xl);
    font-weight: 800;
  }
  .text {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  h3 {
    font-size: 1.0625rem;
    letter-spacing: -0.01em;
  }
  .num {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    margin-right: 4px;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .state::before {
    content: '';
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
  }
  .ok {
    color: var(--ok);
  }
  .info {
    color: var(--info);
  }
  .bad {
    color: var(--bad);
  }
  .off::before {
    background: transparent;
    border: 1.5px solid currentColor;
  }
  .overview {
    display: none;
    color: var(--muted);
    line-height: 1.45;
    max-width: 62ch;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .action {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
  }
  .why {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  @media (min-width: 720px) {
    .row {
      grid-template-columns: 200px 1fr auto;
      padding: 18px 0;
    }
    .overview {
      display: -webkit-box;
    }
    .action {
      grid-column: auto;
      flex-direction: column;
      align-items: flex-end;
      gap: 6px;
    }
    .why {
      font-size: var(--text-sm);
    }
  }
</style>
