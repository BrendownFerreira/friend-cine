<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { TitleListItem } from '@friend-cine/shared';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../lib/api';
  import FilterBar from '../../lib/catalogo/FilterBar.svelte';
  import { DEFAULT_FILTERS, fromQuery, toQuery, type Filters } from '../../lib/catalogo/filters';
  import PosterGrid from '../../lib/catalogo/PosterGrid.svelte';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';

  const PAGE_SIZE = 30;
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado');

  const filters = $derived(fromQuery(page.url.search));
  const key = $derived(toQuery(filters));
  const filtered = $derived(key !== '');

  // shortcut: gêneros e anos saem dos 200 primeiros títulos (limite da API por página); paginar se o acervo passar disso.
  let genres = $state<{ id: number; name: string }[]>([]);
  let years = $state<number[]>([]);
  let tags = $state<{ id: number; name: string }[]>([]);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR');
  $effect(() => {
    // tag sem título agora fica guardada; o filtro só oferece as que têm título
    apiCall('listTags', { query: {} }).then(
      ({ items }) => (tags = items.filter((t) => t.count > 0).sort(byName)),
      () => {},
    );
    apiCall('listTitles', { query: { sort: 'createdAt', pageSize: 200 } }).then(
      ({ items }) => {
        genres = [...new Map(items.flatMap((t) => t.genres).map((g) => [g.id, g])).values()].sort(byName);
        years = [...new Set(items.flatMap((t) => (t.year === null ? [] : [t.year])))].sort((a, b) => b - a);
      },
      () => {},
    );
  });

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
        query: { page: pageNo + 1, pageSize: PAGE_SIZE, sort: 'name', ...(f.kind !== 'all' && { kind: f.kind }), ...(f.genre !== null && { genre: f.genre }), ...(f.tag !== null && { tag: f.tag }), ...(f.year !== null && { year: f.year }), ...(f.q && { q: f.q }) },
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

<svelte:head><title>Catálogo | Friend Cine</title></svelte:head>

<div class="page page-x page-top">
  <header class="head">
    <h1>Catálogo</h1>
    <p class="count" aria-live="polite">{count}</p>
  </header>

  <section class="titles" aria-label="Títulos">
    <FilterBar filters={filters} {genres} {tags} {years} onchange={setFilters} />

    {#if status === 'error' && items.length === 0}
      <ErrorState message={errorText} onretry={() => load(true)} />
    {:else if status === 'ready' && items.length === 0}
      {#if filtered}
        <EmptyState title="Nada com esses filtros." text="Tente outro tipo, gênero ou termo de busca.">
          <Button onclick={() => setFilters(DEFAULT_FILTERS)}>Limpar filtros</Button>
        </EmptyState>
      {:else}
        <EmptyState title="Nenhum título ainda" text="Envie arquivos em Gerenciar › Entrada." icon="play">
          <Button variant="primary" href="/entrada">Ir para Entrada</Button>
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
