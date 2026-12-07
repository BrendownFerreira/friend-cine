<script lang="ts">
  import type { TitleKind } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import Icon from '../ui/Icon.svelte';
  import type { Filters } from './filters';
  import Select from './Select.svelte';

  // as opções chegam com o rótulo que a lista mostra; o filtro guarda a chave (slug ou id), nunca o rótulo
  type Props = {
    filters: Filters;
    categories: { slug: string; label: string }[];
    genres: { id: number; label: string }[];
    tags: { id: number; label: string }[];
    years: number[];
    onchange: (f: Filters) => void;
    oncategory: (slug: string) => void;
  };
  let { filters, categories, genres, tags, years, onchange, oncategory }: Props = $props();

  const kinds: { value: TitleKind | 'all'; label: string }[] = [
    { value: 'all', label: 'Tudo' },
    { value: 'movie', label: 'Filmes' },
    { value: 'series', label: 'Séries' },
    { value: 'other', label: 'Outros' },
  ];
  // valor fora da lista (link velho) a página solta quando as listas chegam; o rótulo é único em cada lista
  const labelOf = <T extends { label: string }>(list: T[], hit: (x: T) => boolean) => list.find(hit)?.label ?? '';
  const keyOf = <T extends { label: string }>(list: T[], label: string) => list.find((x) => x.label === label);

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
  <div class="kinds" role="group" aria-label="Formato">
    {#each kinds as k (k.value)}
      <button type="button" class="chip" aria-pressed={filters.kind === k.value} onclick={() => onchange({ ...filters, kind: k.value })}>{k.label}</button>
    {/each}
  </div>
  <label class="field search">
    <span class="visually-hidden">Buscar título</span>
    <Icon name="search" size={18} />
    <input type="search" placeholder="Buscar título" autocomplete="off" bind:value={text} oninput={typed} {onkeydown} />
  </label>
  <div class="fields">
    <Select label="Categoria" value={labelOf(categories, (x) => x.slug === filters.category)} allLabel="Todas as categorias" options={categories.map((x) => x.label)} onchange={(v) => oncategory(keyOf(categories, v)?.slug ?? '')} />
    <Select label="Gênero" value={labelOf(genres, (x) => x.id === filters.genre)} allLabel="Todos os gêneros" options={genres.map((x) => x.label)} onchange={(v) => onchange({ ...filters, genre: keyOf(genres, v)?.id ?? null })} />
    <Select label="Etiqueta" value={labelOf(tags, (x) => x.id === filters.tag)} allLabel="Todas as etiquetas" options={tags.map((x) => x.label)} onchange={(v) => onchange({ ...filters, tag: keyOf(tags, v)?.id ?? null })} />
    <Select label="Ano" value={filters.year === null ? '' : String(filters.year)} allLabel="Todos os anos" options={years.map(String)} onchange={(v) => onchange({ ...filters, year: v ? Number(v) : null })} />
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
  /* na coluna da direita a lista abre para a esquerda, para não sair da tela */
  .fields :global(.select:nth-child(even) .pop) {
    right: 0;
    left: auto;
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
    .search {
      justify-self: end;
      width: min(100%, 340px);
    }
    .fields {
      grid-column: 1 / -1;
      grid-template-columns: repeat(4, minmax(0, 220px));
    }
    .fields :global(.select:nth-child(even) .pop) {
      right: auto;
      left: 0;
    }
  }
</style>
