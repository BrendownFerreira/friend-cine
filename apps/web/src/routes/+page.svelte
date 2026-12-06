<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { Room, Title, TitleListItem } from '@friend-cine/shared';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../lib/api';
  import FilterBar from '../lib/catalogo/FilterBar.svelte';
  import { DEFAULT_FILTERS, fromQuery, toQuery, type Filters } from '../lib/catalogo/filters';
  import Hero from '../lib/catalogo/Hero.svelte';
  import PosterGrid from '../lib/catalogo/PosterGrid.svelte';
  import RoomsRow from '../lib/catalogo/RoomsRow.svelte';
  import Button from '../lib/ui/Button.svelte';
  import EmptyState from '../lib/ui/EmptyState.svelte';
  import ErrorState from '../lib/ui/ErrorState.svelte';
  import { watchState } from '../lib/titulo/playable-state';
  import Skeleton from '../lib/ui/Skeleton.svelte';

  const PAGE_SIZE = 30;
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado');

  const filters = $derived(fromQuery(page.url.search));
  const key = $derived(toQuery(filters));
  const filtered = $derived(key !== '');

  // destaque, gêneros e anos vêm da mesma chamada.
  // shortcut: só olha os 200 primeiros títulos (limite da API por página), suficiente para o acervo de um grupo; paginar se passar disso.
  let hero = $state<{ title: Title; ready: boolean } | null | undefined>(undefined);
  let genres = $state<string[]>([]);
  let years = $state<number[]>([]);
  let rooms = $state<Room[]>([]);

  $effect(() => {
    void (async () => {
      try {
        const { items } = await apiCall('listTitles', { query: { sort: 'createdAt', pageSize: 200 } });
        genres = [...new Set(items.flatMap((t) => t.genres))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
        years = [...new Set(items.flatMap((t) => (t.year === null ? [] : [t.year])))].sort((a, b) => b - a);
        const cands = items.filter((t) => t.backdropUrl).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
        if (!cands.length) return void (hero = null);
        // o destaque é o mais novo que dá para assistir; sem nenhum, o mais novo mesmo
        const details = await Promise.all(cands.map((c) => apiCall('getTitle', { params: { id: c.id } }).catch(() => null)));
        const i = details.findIndex((d) => d?.playables.some((p) => watchState({ originalState: p.originalState }).canWatch));
        // detalhe que falhou não trava o botão: a página do título explica
        hero = i >= 0 ? { title: cands[i]!, ready: true } : { title: cands[0]!, ready: details[0] === null };
      } catch {
        hero = null;
      }
    })();
    apiCall('listRooms', { query: { pageSize: 50 } }).then((r) => (rooms = r.items), () => (rooms = []));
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
        query: { page: pageNo + 1, pageSize: PAGE_SIZE, ...(f.kind !== 'all' && { kind: f.kind }), ...(f.genre && { genre: f.genre }), ...(f.year !== null && { year: f.year }), ...(f.q && { q: f.q }) },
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

<h1 class="visually-hidden">Catálogo</h1>

{#if hero === undefined}
  <div class="hero-sk"><Skeleton height="100%" radius="0" /></div>
{:else if hero}
  <Hero title={hero.title} ready={hero.ready} />
{/if}

<div class="body page-x" class:page-top={hero === null}>
  {#if rooms.length}
    <RoomsRow {rooms} />
  {/if}

  <section class="titles" aria-labelledby="todos">
    <h2 id="todos" class="visually-hidden">Títulos</h2>
    <FilterBar filters={filters} {genres} {years} onchange={setFilters} />
    <p class="visually-hidden" aria-live="polite">{count}</p>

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
  .hero-sk {
    height: clamp(460px, 124vw, 640px);
  }
  @media (min-width: 720px) {
    .hero-sk {
      height: min(80vh, 56vw);
      min-height: 480px;
    }
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding-bottom: 64px;
  }
  .titles {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    margin-top: 24px;
  }
</style>
