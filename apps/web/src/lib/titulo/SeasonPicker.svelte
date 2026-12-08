<script lang="ts">
  import type { Season } from '@friend-cine/shared';

  type Props = { seasons: Season[]; selected: number; onselect: (id: number) => void };
  let { seasons, selected, onselect }: Props = $props();
</script>

<div class="seasons" role="group" aria-label="Temporadas">
  {#each seasons as s (s.id)}
    <button type="button" aria-pressed={s.id === selected} onclick={() => onselect(s.id)}>{s.name ?? `Temporada ${s.number}`}</button>
  {/each}
</div>

<style>
  .seasons {
    display: flex;
    gap: 8px;
    padding: 4px;
    margin: -4px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  button {
    flex: none;
    min-height: var(--tap);
    padding: 0 18px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.15s var(--ease),
      color 0.15s var(--ease);
  }
  button:hover {
    color: var(--text);
    border-color: var(--muted);
  }
  button[aria-pressed='true'] {
    background: var(--text);
    border-color: var(--text);
    color: var(--bg);
  }
</style>
