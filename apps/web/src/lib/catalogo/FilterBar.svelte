<script lang="ts">
  import type { TitleKind } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import Button from '../ui/Button.svelte';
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
    /** quantos títulos a lista tem com os filtros de agora (null enquanto carrega); vai no botão do painel do celular */
    total?: number | null;
  };
  let { filters, categories, genres, tags, years, onchange, oncategory, total = null }: Props = $props();

  // no celular as quatro listas saem da página e vão para um painel; o resto (abas e busca) fica
  const narrow = new MediaQuery('max-width: 719.98px');
  let sheet: HTMLDialogElement | undefined = $state();
  let opener: HTMLButtonElement | undefined = $state();
  let sheetOpen = $state(false);
  const active = $derived([filters.category !== '', filters.genre !== null, filters.tag !== null, filters.year !== null].filter(Boolean).length);
  const see = $derived(total === null ? 'Ver títulos' : total === 1 ? 'Ver 1 título' : `Ver ${total} títulos`);
  function openSheet() {
    sheet?.showModal();
    sheetOpen = true;
  }
  function closeSheet() {
    sheet?.close();
  }
  // o painel fecha por qualquer caminho (botão, Esc, fundo, Voltar do controle): o foco volta ao botão Filtros
  function closed() {
    sheetOpen = false;
    opener?.focus({ preventScroll: true });
  }
  const clearFields = () => onchange({ ...filters, category: '', genre: null, tag: null, year: null });
  $effect(() => {
    const d = sheet;
    if (!d) return;
    // Esc chega como nav:close (spatial-nav); o de uma lista aberta sobe até aqui e só fecha a lista
    const back = (e: Event) => e.target === d && closeSheet();
    d.addEventListener('nav:close', back);
    return () => d.removeEventListener('nav:close', back);
  });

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
  {#if narrow.current}
    <button bind:this={opener} type="button" class="field open" aria-haspopup="dialog" aria-expanded={sheetOpen} onclick={openSheet}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
      <span>Filtros</span>
      {#if active}<span class="badge">{active}<span class="visually-hidden"> ativos</span></span>{/if}
    </button>
    <!-- o clique no próprio <dialog> só acontece no fundo: o conteúdo inteiro está no .sheet-body -->
    <dialog bind:this={sheet} class="sheet" aria-labelledby="filtros-titulo" data-nav-layer onclose={closed} oncancel={(e) => (e.preventDefault(), closeSheet())} onclick={(e) => e.target === sheet && closeSheet()}>
      <div class="sheet-body">
        <header class="sheet-head">
          <h2 id="filtros-titulo">Filtros</h2>
          <button type="button" class="close" aria-label="Fechar" onclick={closeSheet}><Icon name="close" size={22} /></button>
        </header>
        <div class="fields stack">{@render selects()}</div>
        <footer class="sheet-foot">
          <Button variant="ghost" disabled={!active} onclick={clearFields}>Limpar</Button>
          <Button variant="primary" onclick={closeSheet}>{see}</Button>
        </footer>
      </div>
    </dialog>
  {:else}
    <div class="fields inline">{@render selects()}</div>
  {/if}
</div>

{#snippet selects()}
    <Select label="Categoria" value={labelOf(categories, (x) => x.slug === filters.category)} allLabel="Todas as categorias" options={categories.map((x) => x.label)} onchange={(v) => oncategory(keyOf(categories, v)?.slug ?? '')} />
    <Select label="Gênero" value={labelOf(genres, (x) => x.id === filters.genre)} allLabel="Todos os gêneros" options={genres.map((x) => x.label)} onchange={(v) => onchange({ ...filters, genre: keyOf(genres, v)?.id ?? null })} />
    <Select label="Etiqueta" value={labelOf(tags, (x) => x.id === filters.tag)} allLabel="Todas as etiquetas" options={tags.map((x) => x.label)} onchange={(v) => onchange({ ...filters, tag: keyOf(tags, v)?.id ?? null })} />
    <Select label="Ano" value={filters.year === null ? '' : String(filters.year)} allLabel="Todos os anos" options={years.map(String)} onchange={(v) => onchange({ ...filters, year: v ? Number(v) : null })} />
{/snippet}

<style>
  .bar {
    display: grid;
    gap: 12px;
  }
  .kinds {
    display: flex;
    gap: 8px;
    margin-inline: calc(var(--gutter-start) * -1) calc(var(--gutter-end) * -1);
    padding: 6px var(--gutter-end) 6px var(--gutter-start);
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
    border-radius: var(--radius-pill);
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
  .inline :global(.select:nth-child(even) .pop) {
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
  /* o campo ocupa a caixa inteira (por cima da borda): toque de 44 px */
  input {
    flex: 1;
    min-width: 0;
    height: var(--tap);
    margin-block: -1px;
    border: 0;
    background: transparent;
    color: var(--text);
    outline: none;
  }
  input::-webkit-search-cancel-button {
    filter: invert(1) opacity(0.6);
    cursor: pointer;
  }

  @media (max-width: 719.98px) {
    .bar {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 12px 8px;
    }
    .kinds {
      grid-column: 1 / -1;
    }
  }
  .open {
    color: var(--text);
    font-weight: 600;
    cursor: pointer;
  }
  .open svg {
    color: var(--muted);
  }
  .open:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .badge {
    display: grid;
    place-items: center;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: var(--radius-pill);
    background: var(--accent);
    color: var(--on-accent);
    font-size: var(--text-xs);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .sheet {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    padding: 0;
    /* as listas abrem para cima e podem passar da borda do painel */
    overflow: visible;
    border: 1px solid var(--line);
    border-bottom: 0;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-modal);
  }
  .sheet::backdrop {
    background: rgb(5 8 14 / 0.72);
    backdrop-filter: blur(6px);
  }
  .sheet-body {
    display: grid;
    gap: 16px;
    padding: 8px var(--gutter-end) calc(16px + var(--safe-bottom)) var(--gutter-start);
  }
  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .sheet-head h2 {
    font-size: var(--text-xl);
    font-weight: 800;
  }
  .close {
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    margin-right: -10px;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }
  .close:hover {
    color: var(--text);
    background: var(--raised);
  }
  .stack {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .stack :global(.pop) {
    inset: auto auto calc(100% + 6px) 0;
  }
  .sheet-foot {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
    padding-top: 4px;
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
    .inline :global(.select:nth-child(even) .pop) {
      right: auto;
      left: 0;
    }
  }
</style>
