<script lang="ts">
  import type { TitleKind } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import Icon from '../ui/Icon.svelte';
  import type { Filters } from './filters';
  import Select from './Select.svelte';

  type Named = { id: number; name: string };
  type Props = { filters: Filters; genres: Named[]; tags: Named[]; years: number[]; onchange: (f: Filters) => void };
  let { filters, genres, tags, years, onchange }: Props = $props();

  const kinds: { value: TitleKind | 'all'; label: string }[] = [
    { value: 'all', label: 'Tudo' },
    { value: 'movie', label: 'Filmes' },
    { value: 'series', label: 'Séries' },
    { value: 'other', label: 'Outros' },
  ];
  // a lista mostra o nome e o filtro guarda o id
  const nameOf = (list: Named[], id: number | null) => list.find((x) => x.id === id)?.name ?? '';
  const idOf = (list: Named[], name: string) => list.find((x) => x.name === name)?.id ?? null;

  // a busca espera 250 ms parados; o campo só segue a URL quando a mudança veio de fora (ex.: "Limpar filtros")
  // svelte-ignore state_referenced_locally
  let text = $state(filters.q);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const q = filters.q;
    untrack(() => {
      if (!timer && q !== text.trim()) text = q;
    });
  });
  function typed() {
    clearTimeout(timer);
    timer = setTimeout(apply, 250);
  }
  function apply() {
    clearTimeout(timer);
    timer = undefined;
    onchange({ ...filters, q: text.trim() });
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    apply();
    (e.currentTarget as HTMLElement).blur();
  }
</script>

<div class="bar" role="search">
  <div class="kinds" role="group" aria-label="Tipo">
    {#each kinds as k (k.value)}
      <button type="button" class="chip" aria-pressed={filters.kind === k.value} onclick={() => onchange({ ...filters, kind: k.value })}>{k.label}</button>
    {/each}
  </div>
  <div class="fields">
    <Select label="Gênero" value={nameOf(genres, filters.genre)} allLabel="Todos os gêneros" options={genres.map((x) => x.name)} onchange={(v) => onchange({ ...filters, genre: idOf(genres, v) })} />
    <Select label="Etiqueta" value={nameOf(tags, filters.tag)} allLabel="Todas as etiquetas" options={tags.map((x) => x.name)} onchange={(v) => onchange({ ...filters, tag: idOf(tags, v) })} />
    <Select label="Ano" value={filters.year === null ? '' : String(filters.year)} allLabel="Todos os anos" options={years.map(String)} onchange={(v) => onchange({ ...filters, year: v ? Number(v) : null })} />
    <label class="field search">
      <span class="visually-hidden">Buscar título</span>
      <Icon name="search" size={18} />
      <input type="search" placeholder="Buscar título" autocomplete="off" bind:value={text} oninput={typed} {onkeydown} />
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
    padding: 6px var(--gutter);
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
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--tap);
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
  input {
    flex: 1;
    min-width: 0;
    height: calc(var(--tap) - 2px);
    border: 0;
    background: transparent;
    color: var(--text);
    outline: none;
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
      grid-template-columns: minmax(140px, 190px) minmax(140px, 190px) minmax(110px, 150px) minmax(180px, 1fr);
      justify-self: end;
      width: min(100%, 820px);
    }
    .search {
      grid-column: auto;
    }
  }
</style>
