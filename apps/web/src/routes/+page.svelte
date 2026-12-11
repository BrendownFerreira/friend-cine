<script lang="ts">
  import type { Category, Collection, Room, Title, TitleKind, TitleListItem } from '@friend-cine/shared';
  import { canOpenIncoming } from '../lib/admin/access';
  import ContinueRail from '../lib/assistir/ContinueRail.svelte';
  import { apiCall, ApiClientError } from '../lib/api';
  import { categoryShelves } from '../lib/catalogo/shelves';
  import { toQuery, DEFAULT_FILTERS } from '../lib/catalogo/filters';
  import CollectionRail from '../lib/catalogo/CollectionRail.svelte';
  import Hero from '../lib/catalogo/Hero.svelte';
  import RoomsRow from '../lib/catalogo/RoomsRow.svelte';
  import TitleRail from '../lib/catalogo/TitleRail.svelte';
  import Button from '../lib/ui/Button.svelte';
  import EmptyState from '../lib/ui/EmptyState.svelte';
  import ErrorState from '../lib/ui/ErrorState.svelte';
  import Skeleton from '../lib/ui/Skeleton.svelte';
  import { watchState } from '../lib/titulo/playable-state';

  // shortcut: a página inicial monta os trilhos com os 200 títulos mais novos (limite da API por página); o Catálogo pagina tudo.
  const RAIL_MAX = 20;
  const RAIL_MIN = 3;

  let titles = $state<TitleListItem[] | null>(null);
  let errorText = $state('');
  let hero = $state<{ title: Title; ready: boolean } | null | undefined>(undefined);
  let rooms = $state<Room[]>([]);
  let roomsStatus = $state<'loading' | 'error' | 'ready'>('loading');
  let collections = $state<Collection[]>([]);
  let categories = $state<Category[]>([]);

  async function load() {
    errorText = '';
    titles = null;
    hero = undefined;
    try {
      const { items } = await apiCall('listTitles', { query: { sort: 'createdAt', pageSize: 200 } });
      titles = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const cands = titles.filter((t) => t.backdropUrl).slice(0, 5);
      if (!cands.length) return void (hero = null);
      // o destaque é o mais novo que dá para assistir; sem nenhum, o mais novo mesmo
      const details = await Promise.all(cands.map((c) => apiCall('getTitle', { params: { id: c.id } }).catch(() => null)));
      const i = details.findIndex((d) => d?.playables.some((p) => watchState({ originalState: p.originalState }).canWatch));
      // detalhe que falhou não trava o botão: a página do título explica
      hero = i >= 0 ? { title: cands[i]!, ready: true } : { title: cands[0]!, ready: details[0] === null };
    } catch (e) {
      errorText = e instanceof ApiClientError ? e.message : 'Algo deu errado';
      titles = [];
      hero = null;
    }
  }
  function loadRooms() {
    roomsStatus = 'loading';
    apiCall('listRooms', { query: { pageSize: 50 } }).then(
      (r) => ((rooms = r.items), (roomsStatus = 'ready')),
      () => (roomsStatus = 'error'),
    );
  }
  $effect(() => {
    void load();
    loadRooms();
    // trilhos extras: sem eles o início segue completo. Só as coleções-raiz (as outras se abrem por dentro delas); coleção vazia não tem capa nem o que mostrar
    apiCall('listCollections', { query: { pageSize: 20, root: '1' } }).then((r) => (collections = r.items.filter((c) => c.count > 0)), () => (collections = []));
    apiCall('listCategories', {}).then((r) => (categories = r.items), () => (categories = []));
  });

  type Rail = { id: string; title: string; items: TitleListItem[]; more: string };
  const kindRails: { kind: TitleKind; title: string }[] = [
    { kind: 'movie', title: 'Filmes' },
    { kind: 'series', title: 'Séries' },
    { kind: 'other', title: 'Outros vídeos' },
  ];
  const link = (f: Partial<typeof DEFAULT_FILTERS>) => `/catalogo${toQuery({ ...DEFAULT_FILTERS, ...f })}`;

  const rails = $derived.by((): Rail[] => {
    if (!titles?.length) return [];
    const out: Rail[] = [{ id: 'trilho-novos', title: 'Adicionados recentemente', items: titles.slice(0, RAIL_MAX), more: '/catalogo' }];
    // uma prateleira por categoria com título, na ordem das categorias; o nome é o que o dono deu a ela
    for (const s of categoryShelves(titles, categories)) {
      out.push({ id: `trilho-categoria-${s.category.slug}`, title: s.category.name, items: s.items.slice(0, RAIL_MAX), more: link({ category: s.category.slug }) });
    }
    for (const k of kindRails) {
      const items = titles.filter((t) => t.kind === k.kind);
      if (items.length >= RAIL_MIN) out.push({ id: `trilho-${k.kind}`, title: k.title, items: items.slice(0, RAIL_MAX), more: link({ kind: k.kind }) });
    }
    // os gêneros com mais títulos viram trilhos próprios
    const byGenre: { id: number; name: string; list: TitleListItem[] }[] = [];
    for (const t of titles) for (const g of t.genres) {
      let entry = byGenre.find((e) => e.id === g.id);
      if (!entry) byGenre.push((entry = { id: g.id, name: g.name, list: [] }));
      entry.list.push(t);
    }
    byGenre
      .filter((e) => e.list.length >= RAIL_MIN)
      .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name, 'pt-BR'))
      .slice(0, 4)
      .forEach((e, i) => out.push({ id: `trilho-genero-${i}`, title: e.name, items: e.list.slice(0, RAIL_MAX), more: link({ genre: e.id }) }));
    return out;
  });
</script>

<svelte:head><title>Friend Cine</title></svelte:head>

<h1 class="visually-hidden">Friend Cine: início</h1>

{#if hero === undefined}
  <div class="hero-sk"><Skeleton height="100%" radius="0" /></div>
{:else if hero}
  <Hero title={hero.title} ready={hero.ready} />
{/if}

<div class="body" class:page-top={hero === null}>
  <ContinueRail {titles} />
  <RoomsRow {rooms} status={roomsStatus} onretry={loadRooms} />

  {#if titles === null}
    <div class="rail-sk page-x" aria-hidden="true">
      <Skeleton width="180px" height="22px" />
      <div class="sk-row">
        {#each { length: 8 }, i (i)}<div class="sk-card"><Skeleton height="100%" /></div>{/each}
      </div>
    </div>
  {:else if errorText}
    <div class="page-x"><ErrorState message={errorText} onretry={load} /></div>
  {:else if rails.length === 0}
    <div class="page-x">
      <EmptyState illustration="TelaVazia" title="Nenhum título ainda" text={$canOpenIncoming ? 'Envie arquivos na Entrada da administração e eles aparecem aqui.' : 'Quando houver filmes e séries, eles aparecem aqui.'} icon="play">
        {#if $canOpenIncoming}<Button variant="primary" href="/admin/entrada">Ir para Entrada</Button>{/if}
      </EmptyState>
    </div>
  {:else}
    {#each rails as r (r.id)}
      <TitleRail id={r.id} title={r.title} items={r.items} more={r.more} />
      {#if r.id === 'trilho-novos' && collections.length}
        <CollectionRail id="trilho-colecoes" title="Coleções" {collections} more="/colecoes" />
      {/if}
    {/each}
    <div class="all page-x">
      <Button icon="grid" href="/catalogo">Ver o catálogo completo</Button>
    </div>
  {/if}
</div>

<style>
  .hero-sk {
    height: clamp(420px, 110vw, 560px);
  }
  @media (min-width: 720px) {
    .hero-sk {
      height: min(68vh, 44vw);
      min-height: 440px;
    }
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: clamp(28px, 4vw, 44px);
    padding-bottom: 72px;
  }
  .rail-sk {
    display: grid;
    gap: 12px;
  }
  .sk-row {
    display: flex;
    gap: 14px;
    overflow: hidden;
  }
  .sk-card {
    flex: 0 0 clamp(118px, 12.5vw, 210px);
    aspect-ratio: 2 / 3;
  }
  .all {
    display: flex;
    justify-content: center;
  }
</style>
