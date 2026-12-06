<script lang="ts">
  import type { TitleKind } from '@friend-cine/shared';
  import Icon from '../ui/Icon.svelte';
  import type { Filters } from './filters';

  type Props = { filters: Filters; genres: string[]; years: number[]; onchange: (f: Filters) => void };
  let { filters, genres, years, onchange }: Props = $props();

  const kinds: { value: TitleKind | 'all'; label: string }[] = [
    { value: 'all', label: 'Tudo' },
    { value: 'movie', label: 'Filmes' },
    { value: 'series', label: 'Séries' },
    { value: 'anime', label: 'Animes' },
    { value: 'other', label: 'Outros' },
  ];

  // a busca espera 250 ms parados; o campo só segue a URL quando a mudança veio de fora (ex.: "Limpar filtros")
  // svelte-ignore state_referenced_locally
  let text = $state(filters.q);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!timer && filters.q !== text) text = filters.q;
  });
  function typed() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      onchange({ ...filters, q: text.trim() });
    }, 250);
  }
</script>

<div class="bar" role="search">
  <div class="kinds" role="group" aria-label="Tipo">
    {#each kinds as k (k.value)}
      <button type="button" class="chip" aria-pressed={filters.kind === k.value} onclick={() => onchange({ ...filters, kind: k.value })}>{k.label}</button>
    {/each}
  </div>
  <div class="fields">
    <label class="field">
      <span class="visually-hidden">Gênero</span>
      <select value={filters.genre} onchange={(e) => onchange({ ...filters, genre: e.currentTarget.value })}>
        <option value="">Todos os gêneros</option>
        {#each genres as g (g)}<option value={g}>{g}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span class="visually-hidden">Ano</span>
      <select value={filters.year ?? ''} onchange={(e) => onchange({ ...filters, year: e.currentTarget.value ? Number(e.currentTarget.value) : null })}>
        <option value="">Todos os anos</option>
        {#each years as y (y)}<option value={y}>{y}</option>{/each}
      </select>
    </label>
    <label class="field search">
      <span class="visually-hidden">Buscar título</span>
      <Icon name="search" size={18} />
      <input type="search" placeholder="Buscar título" autocomplete="off" bind:value={text} oninput={typed} />
    </label>
  </div>
</div>

<style>
  .bar {
    display: grid;
    gap: 12px;
  }
  .kinds {
    display: flex;
    gap: 8px;
    margin-inline: calc(var(--gutter) * -1);
    padding: 4px var(--gutter);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .kinds::-webkit-scrollbar {
    display: none;
  }
  .chip {
    flex: none;
    min-height: var(--tap);
    padding: 0 18px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.15s var(--ease),
      color 0.15s var(--ease);
  }
  .chip:hover {
    color: var(--text);
    background: var(--raised);
  }
  .chip[aria-pressed='true'] {
    border-color: var(--text);
    background: var(--text);
    color: var(--bg);
  }
  .fields {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--muted);
  }
  .field:focus-within {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .field:hover {
    border-color: var(--muted);
  }
  .search {
    grid-column: 1 / -1;
  }
  select,
  input {
    flex: 1;
    min-width: 0;
    height: calc(var(--tap) - 2px);
    border: 0;
    background: transparent;
    color: var(--text);
    outline: none;
  }
  select {
    cursor: pointer;
  }
  select option {
    background: var(--surface);
  }
  input::-webkit-search-cancel-button {
    filter: invert(1) opacity(0.6);
    cursor: pointer;
  }

  @media (min-width: 900px) {
    .bar {
      grid-template-columns: auto 1fr;
      align-items: center;
      gap: 24px;
    }
    .kinds {
      margin-inline: 0;
      padding-inline: 0;
    }
    .fields {
      grid-template-columns: minmax(150px, 200px) minmax(130px, 170px) minmax(200px, 1fr);
      justify-self: end;
      width: min(100%, 640px);
    }
    .search {
      grid-column: auto;
    }
  }
</style>
