<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { Category, Genre, Person, Tag, TitleListItem } from '@friend-cine/shared';
  import { tick, untrack } from 'svelte';
  import { canOpenIncoming } from '../../lib/admin/access';
  import { ApiClientError, apiCall } from '../../lib/api';
  import { categoryChoices, genreChoices, pickCategory, tagChoices } from '../../lib/catalogo/facets';
  import FilterBar from '../../lib/catalogo/FilterBar.svelte';
  import { DEFAULT_FILTERS, fromQuery, toQuery, type Filters } from '../../lib/catalogo/filters';
  import PosterGrid from '../../lib/catalogo/PosterGrid.svelte';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';
  import PersonPhoto from '../../lib/ui/PersonPhoto.svelte';

  const PAGE_SIZE = 30;
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado');

  const filters = $derived(fromQuery(page.url.search));
  const key = $derived(toQuery(filters));
  const filtered = $derived(key !== '');

  // shortcut: os anos saem dos 200 primeiros títulos (limite da API por página); paginar se o acervo passar disso.
  // Categorias, gêneros e etiquetas vêm das listas próprias; sem elas a página segue, só sem esses filtros.
  let allCategories = $state<Category[]>([]);
  let allGenres = $state<Genre[]>([]);
  let allTags = $state<Tag[]>([]);
  let loaded = $state({ categories: false, genres: false, tags: false });
  let years = $state<number[]>([]);
  $effect(() => {
    apiCall('listCategories', {}).then(
      ({ items }) => ((allCategories = items), (loaded.categories = true)),
      () => {},
    );
    apiCall('listGenres', { query: {} }).then(
      ({ items }) => ((allGenres = items), (loaded.genres = true)),
      () => {},
    );
    apiCall('listTags', { query: {} }).then(
      ({ items }) => ((allTags = items), (loaded.tags = true)),
      () => {},
    );
    apiCall('listTitles', { query: { sort: 'createdAt', pageSize: 200 } }).then(
      ({ items }) => (years = [...new Set(items.flatMap((t) => (t.year === null ? [] : [t.year])))].sort((a, b) => b - a)),
      () => {},
    );
  });
  const categoryOptions = $derived(categoryChoices(allCategories, filters.category));
  const genreOptions = $derived(genreChoices(allGenres, filters.category, allCategories, filters.genre));
  const tagOptions = $derived(tagChoices(allTags, filters.tag));
  // link velho (gênero apagado, categoria que não existe mais): depois que a lista chega, o filtro sai da URL
  $effect(() => {
    const f = filters;
    const stale = {
      category: loaded.categories && f.category !== '' && !allCategories.some((c) => c.slug === f.category),
      genre: loaded.genres && f.genre !== null && !allGenres.some((g) => g.id === f.genre),
      tag: loaded.tags && f.tag !== null && !allTags.some((t) => t.id === f.tag),
    };
    if (stale.category || stale.genre || stale.tag) {
      void goto(`${page.url.pathname}${toQuery({ ...f, ...(stale.category && { category: '' }), ...(stale.genre && { genre: null }), ...(stale.tag && { tag: null }) })}`, { replace: true, reset: false });
    }
  });

  // filtro por pessoa: o nome do topo vem de getPerson; pessoa que não existe (404) tem o vazio próprio, o resto só fica sem o nome
  const personId = $derived(filters.person);
  let person = $state<Person | null>(null);
  let personMissing = $state(false);
  $effect(() => {
    const id = personId;
    person = null;
    personMissing = false;
    if (id === null) return;
    let live = true;
    apiCall('getPerson', { params: { id } }).then(
      (p) => live && (person = p),
      (e) => live && (personMissing = e instanceof ApiClientError && e.code === 'NOT_FOUND'),
    );
    return () => (live = false);
  });
  // o botão some junto com o filtro: o foco vai para o título da página em vez de cair no corpo
  let heading: HTMLElement | undefined = $state();
  const clearPerson = () => setFilters({ ...filters, person: null }).then(() => heading?.focus());

  let items = $state<TitleListItem[]>([]);
  let total = $state(0);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let errorText = $state('');
  let pageNo = 0;
  let seq = 0;

  async function load(reset: boolean) {
    const mine = ++seq;
    if (reset) {
      items = [];
      total = 0;
      pageNo = 0;
    }
    status = 'loading';
    const f = filters;
    try {
      const res = await apiCall('listTitles', {
        query: { page: pageNo + 1, pageSize: PAGE_SIZE, sort: 'name', ...(f.kind !== 'all' && { kind: f.kind }), ...(f.category && { category: f.category }), ...(f.genre !== null && { genre: f.genre }), ...(f.tag !== null && { tag: f.tag }), ...(f.person !== null && { person: f.person }), ...(f.year !== null && { year: f.year }), ...(f.q && { q: f.q }) },
      });
      if (mine !== seq) return; // chegou depois de o filtro mudar
      pageNo++;
      const known = new Set(items.map((t) => t.id));
      const fresh = reset ? res.items : res.items.filter((t) => !known.has(t.id));
      items = reset ? fresh : [...items, ...fresh];
      // página sem novidade: para de pedir mais
      total = !reset && fresh.length === 0 ? items.length : res.total;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      errorText = message(e);
      status = 'error';
    }
  }
  $effect(() => {
    void key;
    untrack(() => load(true));
  });
  const more = () => status === 'ready' && items.length < total && load(false);

  // voltar do título devolve a lista, a rolagem e o foco no cartão de onde saiu
  export const snapshot = {
    capture: () => ({ key, items, total, pageNo, scrollY, from: (document.activeElement as HTMLElement | null)?.closest('a')?.getAttribute('href') ?? null }),
    async restore(s: { key: string; items: TitleListItem[]; total: number; pageNo: number; scrollY: number; from: string | null }) {
      if (s.key !== key) return;
      seq++; // descarta a carga inicial que já saiu
      ({ items, total, pageNo } = s);
      status = 'ready';
      await tick();
      scrollTo(0, s.scrollY);
      if (s.from) document.querySelector<HTMLElement>(`a[href="${s.from}"]`)?.focus({ preventScroll: true });
    },
  };

  const count = $derived(status !== 'ready' ? '' : total === 0 ? 'Nenhum título' : total === 1 ? '1 título' : `${total} títulos`);
  const setFilters = (f: Filters) => goto(`${page.url.pathname}${toQuery(f)}`, { replace: true, reset: false });
</script>

<svelte:head><title>{person ? `Títulos com ${person.name}` : 'Catálogo'} | Friend Cine</title></svelte:head>

<div class="page page-x page-top">
  <header class="head">
    <div class="who">
      {#if person}<PersonPhoto name={person.name} photoUrl={person.photoUrl} size={48} />{/if}
      <h1 bind:this={heading} tabindex="-1" class:named={person}>{person ? `Títulos com ${person.name}` : 'Catálogo'}</h1>
    </div>
    <p class="count" aria-live="polite">{count}</p>
    {#if personId !== null && !personMissing}
      <Button variant="ghost" icon="close" class="clear-person" onclick={clearPerson}>Tirar filtro <span class="visually-hidden">de pessoa</span></Button>
    {/if}
  </header>

  <section class="titles" aria-label="Títulos">
    <FilterBar {filters} categories={categoryOptions} genres={genreOptions} tags={tagOptions} {years} total={status === 'ready' ? total : null} onchange={setFilters} oncategory={(slug) => setFilters(pickCategory(filters, slug, allGenres, allCategories))} />

    {#if personMissing}
      <EmptyState illustration="NaoEncontrado" title="Pessoa não encontrada" text="Ninguém com esse endereço está no catálogo. O link pode ser antigo ou estar errado." icon="search">
        <Button onclick={clearPerson}>Tirar filtro de pessoa</Button>
      </EmptyState>
    {:else if status === 'error' && items.length === 0}
      <ErrorState message={errorText} onretry={() => load(true)} />
    {:else if status === 'ready' && items.length === 0}
      {#if filtered}
        <EmptyState illustration="Busca" title="Nada com esses filtros." text="Tente outro formato, categoria, gênero ou termo de busca.">
          <Button onclick={() => setFilters(DEFAULT_FILTERS)}>Limpar filtros</Button>
        </EmptyState>
      {:else}
        <EmptyState illustration="TelaVazia" title="Nenhum título ainda" text={$canOpenIncoming ? 'Envie arquivos na Entrada da administração.' : 'Quando houver filmes e séries, eles aparecem aqui.'} icon="play">
          {#if $canOpenIncoming}<Button variant="primary" href="/admin/entrada">Ir para Entrada</Button>{/if}
        </EmptyState>
      {/if}
    {:else}
      <PosterGrid {items} loading={status === 'loading'} hasMore={status === 'ready' && items.length < total} onmore={more} />
      {#if status === 'error'}
        <ErrorState title="Não foi possível carregar mais" message={errorText} onretry={() => load(false)} />
      {/if}
    {/if}
  </section>
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
    padding-bottom: 64px;
  }
  .head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px 16px;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  /* "Títulos com" e um nome comprido: menor no celular, para não ocupar a tela em três linhas */
  .named {
    font-size: clamp(var(--text-xl), 6.5vw, var(--text-3xl));
    text-wrap: balance;
  }
  .head :global(.clear-person) {
    margin-left: auto;
  }
  .count {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .titles {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
</style>
