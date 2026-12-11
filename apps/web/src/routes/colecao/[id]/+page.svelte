<script lang="ts">
  import type { CollectionDetail, CollectionItem } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import Can from '../../../lib/auth/Can.svelte';
  import PosterCard from '../../../lib/catalogo/PosterCard.svelte';
  import TitleRail from '../../../lib/catalogo/TitleRail.svelte';
  import { KIND_LABELS, byRelease, itemKey } from '../../../lib/colecao/items';
  import { ROLE_LABELS } from '../../../lib/editor/classification';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  let { data }: { data: { id: number | null } } = $props();

  let col = $state<CollectionDetail | null>(null);
  let status = $state<'loading' | 'ok' | 'missing' | 'error'>('loading');
  let loadError = $state('');
  // as filhas abertas: dão a prateleira de cada uma e o ano delas na ordem de lançamento
  let children = $state<Record<number, CollectionDetail | null>>({});
  let order = $state<'story' | 'release'>('story');
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const kinds = { movie: 'Filme', series: 'Série', other: 'Outro' } as const;
  const nameOf = (i: CollectionItem) => (i.type === 'title' ? i.title.name : i.collection.name);
  const posterOf = (i: CollectionItem) => (i.type === 'title' ? i.title.posterUrl : i.collection.posterUrl);
  // imagem que não carrega some e deixa o fundo do quadro (o nome ao lado diz o que é)
  const hide = (e: Event) => ((e.currentTarget as HTMLElement).style.visibility = 'hidden');
  const hrefOf = (i: CollectionItem) => (i.type === 'title' ? `/titulo/${i.title.id}` : `/colecao/${i.collection.id}`);

  const big = $derived(col?.kind === 'universe' || col?.kind === 'studio');
  const story = $derived(col?.kind === 'franchise' || col?.kind === 'saga');
  const childYears = $derived(
    Object.fromEntries(
      Object.entries(children).map(([id, d]) => {
        // shortcut: só os títulos diretos da filha; uma neta sem título direto na filha não conta o ano
        const years = d?.items.flatMap((i) => (i.type === 'title' && i.title.year !== null ? [i.title.year] : [])) ?? [];
        return [id, years.length ? Math.min(...years) : null];
      }),
    ),
  );
  const ordered = $derived(col ? (order === 'release' ? byRelease(col.items, childYears) : col.items) : []);
  const titleItems = $derived(ordered.filter((i) => i.type === 'title'));
  const childItems = $derived(ordered.filter((i) => i.type === 'collection'));
  // a prateleira da filha: os títulos dela e as coleções de dentro dela, na ordem dela
  const shelf = (d: CollectionDetail) =>
    d.items.map((i) => (i.type === 'title' ? i.title : { id: i.collection.id, name: i.collection.name, posterUrl: i.collection.posterUrl, href: `/colecao/${i.collection.id}` }));

  let seq = 0;
  $effect(() => {
    const id = data.id;
    untrack(() => {
      if (col?.id !== id) status = 'loading'; // outra coleção (link de pai ou de filha): sem mostrar a anterior
      order = 'story';
      void load(id);
    });
  });

  async function load(id: number | null) {
    const mine = ++seq;
    if (id === null) {
      status = 'missing';
      return;
    }
    try {
      const c = await apiCall('getCollection', { params: { id } });
      if (mine !== seq) return;
      col = c;
      status = 'ok';
      void loadChildren(c, mine);
    } catch (e) {
      if (mine !== seq) return;
      status = e instanceof ApiClientError && e.code === 'NOT_FOUND' ? 'missing' : 'error';
      loadError = message(e);
    }
  }
  async function loadChildren(c: CollectionDetail, mine = seq) {
    const ids = c.items.flatMap((i) => (i.type === 'collection' ? [i.collection.id] : []));
    const found = await Promise.all(ids.map((id) => apiCall('getCollection', { params: { id } }).catch(() => null)));
    if (mine === seq) children = Object.fromEntries(ids.map((id, k) => [id, found[k] ?? null]));
  }
</script>

<svelte:head><title>{col ? `${col.name} | ` : ''}Coleção | Friend Cine</title></svelte:head>

{#if status === 'loading'}
  <div class="page-top page-x" aria-busy="true" aria-label="Carregando a coleção"><Skeleton height="320px" /></div>
{:else if status === 'missing'}
  <div class="page-top page-x">
    <EmptyState illustration="NaoEncontrado" icon="grid" title="Coleção não encontrada." text="Ela pode ter sido apagada.">
      <Button href="/colecoes">Ver as coleções</Button>
    </EmptyState>
  </div>
{:else if status === 'error' || !col}
  <div class="page-top page-x"><ErrorState message={loadError} onretry={() => load(data.id)} /></div>
{:else}
  <section class="top" class:big class:bare={!col.backdropUrl} aria-labelledby="titulo-colecao">
    {#if col.backdropUrl}<img class="backdrop" src={col.backdropUrl} alt="" fetchpriority="high" onerror={hide} />{/if}
    <div class="shade" aria-hidden="true"></div>
    <div class="inner page-x">
      {#if !big}
        <span class="cover">
          {#if col.posterUrl}<img src={col.posterUrl} alt="" onerror={hide} />{:else}<span class="fallback" aria-hidden="true">{col.name}</span>{/if}
        </span>
      {/if}
      <div class="head">
        <nav class="crumbs" aria-label="Onde esta coleção está">
          <a href="/colecoes">Coleções</a>
          {#if col.parents.length}
            <span aria-hidden="true">›</span>
            <span class="parents">
              {#each col.parents as p, i (p.id)}<a href={`/colecao/${p.id}`}>{p.name}</a>{#if i < col.parents.length - 1}<span class="sep">, </span>{/if}{/each}
            </span>
          {/if}
        </nav>
        <h1 id="titulo-colecao">{col.name}</h1>
        <p class="meta">
          <span class="kind">{KIND_LABELS[col.kind].one}</span>
          <span>{plural(col.count, 'título', 'títulos')}</span>
          {#if childItems.length}<span>{plural(childItems.length, 'coleção', 'coleções')}</span>{/if}
        </p>
        <Can permission="collections.manage">
          <div class="actions">
            <Button icon="gear" href={`/admin/colecoes/${col.id}`}>Editar coleção</Button>
          </div>
        </Can>
      </div>
    </div>
  </section>

  <div class="body page-x">
    {#if col.items.length === 0}
      <EmptyState illustration="TelaVazia" icon="grid" title="Nada nesta coleção ainda." text="Quando houver títulos ou outras coleções aqui, eles aparecem na ordem escolhida.">
        <Can permission="collections.manage"><Button variant="primary" href={`/admin/colecoes/${col.id}`}>Adicionar itens</Button></Can>
      </EmptyState>
    {:else if big}
      <div class="shelves">
        {#each childItems as it (itemKey(it))}
          {#if it.type === 'collection'}
            {@const d = children[it.collection.id]}
            {#if d && d.items.length}
              <TitleRail id={`filha-${it.collection.id}`} title={it.collection.name} items={shelf(d)} more={`/colecao/${it.collection.id}`} />
            {:else}
              <section class="lone page-x" aria-labelledby={`filha-${it.collection.id}`}>
                <h2 id={`filha-${it.collection.id}`}><a href={`/colecao/${it.collection.id}`}>{it.collection.name}</a></h2>
                <p class="none">{d === undefined ? 'Carregando…' : 'Nenhum título ainda.'}</p>
              </section>
            {/if}
          {/if}
        {/each}
        {#if titleItems.length}
          <TitleRail id="soltos" title={childItems.length ? 'Outros títulos' : 'Títulos'} items={titleItems.flatMap((i) => (i.type === 'title' ? [i.title] : []))} />
        {/if}
      </div>
    {:else if story}
      {#if titleItems.length}
        <div class="bar">
          <h2 id="na-ordem">{order === 'story' ? 'Na ordem da história' : 'Na ordem de lançamento'}</h2>
          <div class="order" role="group" aria-label="Ordem">
            <button type="button" aria-pressed={order === 'story'} onclick={() => (order = 'story')}>Ordem da história</button>
            <button type="button" aria-pressed={order === 'release'} onclick={() => (order = 'release')}>Ordem de lançamento</button>
          </div>
        </div>
        <ol class="story" aria-labelledby="na-ordem">
          {#each titleItems as it, i (itemKey(it))}
            {#if it.type === 'title'}
              <li>
                <a class="entry" href={`/titulo/${it.title.id}`}>
                  <span class="num" aria-hidden="true">{i + 1}</span>
                  <span class="still">{#if it.title.backdropUrl || it.title.posterUrl}<img src={it.title.backdropUrl ?? it.title.posterUrl} alt="" loading="lazy" onerror={hide} />{/if}</span>
                  <span class="txt">
                    <span class="ename">{it.title.name}</span>
                    <span class="emeta">
                      {#if it.title.year}<span>{it.title.year}</span>{/if}
                      <span>{kinds[it.title.kind]}</span>
                      {#if it.role !== 'main'}<span class="badge">{ROLE_LABELS[it.role]}</span>{/if}
                    </span>
                    {#if it.title.overview}<span class="ov">{it.title.overview}</span>{/if}
                  </span>
                </a>
              </li>
            {/if}
          {/each}
        </ol>
      {/if}
      {#if childItems.length}
        <div class="after" class:alone={!titleItems.length}>
          <TitleRail
            id="filhas"
            title={`Coleções em ${col.name}`}
            items={childItems.flatMap((i) => (i.type === 'collection' ? [{ id: i.collection.id, name: i.collection.name, posterUrl: i.collection.posterUrl, href: `/colecao/${i.collection.id}` }] : []))}
          />
        </div>
      {/if}
    {:else}
      <ul class="grid">
        {#each ordered as it (itemKey(it))}
          {@const t = it.type === 'title' ? it.title : null}
          <li><PosterCard href={hrefOf(it)} name={nameOf(it)} posterUrl={posterOf(it)} previewUrl={t?.previewUrl} ageRating={t?.ageRating} ageRatingSource={t?.ageRatingSource} quality={t?.quality} /></li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .top {
    position: relative;
    display: flex;
    align-items: flex-end;
    min-height: clamp(340px, 86vw, 440px);
    padding-top: var(--header-h);
    overflow: hidden;
    background: linear-gradient(to bottom, var(--surface), var(--bg));
  }
  .top.big {
    min-height: clamp(420px, 110vw, 560px);
  }
  /* sem fundo, nada a mostrar no alto: o cabeçalho encolhe até o conteúdo */
  .top.bare {
    min-height: 0;
    padding-top: calc(var(--header-h) + 32px);
  }
  .backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 20%;
  }
  .shade {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(to top, var(--bg) 0%, rgb(10 14 23 / 0.8) 38%, rgb(10 14 23 / 0.25) 75%),
      linear-gradient(to right, rgb(10 14 23 / 0.8) 0%, rgb(10 14 23 / 0.3) 50%, transparent 80%);
  }
  .inner {
    position: relative;
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr);
    gap: 20px;
    align-items: end;
    width: 100%;
    padding-bottom: 28px;
  }
  .big .inner {
    grid-template-columns: minmax(0, 1fr);
    padding-bottom: 36px;
  }
  .cover {
    display: block;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow-float);
  }
  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 8px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .head {
    display: grid;
    justify-items: start;
    gap: 10px;
    min-width: 0;
    max-width: 760px;
  }
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .crumbs a {
    color: var(--text);
    font-weight: 600;
    text-underline-offset: 3px;
  }
  /* 20 px de desenho; a área de toque cresce para cima e para baixo até --tap */
  .crumbs a {
    position: relative;
  }
  .crumbs a::after {
    content: '';
    position: absolute;
    inset: calc((1lh - var(--tap)) / 2) -4px;
  }
  .sep {
    color: var(--muted);
  }
  h1 {
    font-size: clamp(var(--text-2xl), 7vw, var(--text-3xl));
    line-height: 1.05;
    overflow-wrap: anywhere;
  }
  .big h1 {
    font-size: clamp(var(--text-3xl), 9vw, var(--text-5xl));
    letter-spacing: -0.035em;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .kind {
    color: var(--text);
    font-weight: 600;
  }
  .actions {
    margin-top: 6px;
  }
  .body {
    padding-top: 8px;
    padding-bottom: 96px;
  }
  .none {
    color: var(--muted);
    font-size: var(--text-sm);
  }

  /* universo e estúdio: as prateleiras já trazem a própria margem lateral */
  .shelves {
    display: grid;
    gap: 36px;
    margin-inline: calc(var(--gutter-start) * -1) calc(var(--gutter-end) * -1);
    padding-top: 16px;
  }
  .lone {
    display: grid;
    gap: 6px;
  }
  .lone h2,
  .bar h2 {
    font-size: var(--text-lg);
    letter-spacing: -0.015em;
  }
  .lone a {
    text-decoration: none;
  }
  .lone a:hover {
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  /* franquia e saga */
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 24px;
    margin: 16px 0 18px;
  }
  .order {
    display: inline-flex;
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
  }
  .order button {
    position: relative;
    min-height: calc(var(--tap) - 8px);
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  /* 36 px de desenho, a área de toque chega a --tap pela moldura */
  .order button::after {
    content: '';
    position: absolute;
    inset: -4px 0;
  }
  .order button:hover {
    color: var(--text);
  }
  .order button[aria-pressed='true'] {
    background: var(--text);
    color: var(--bg);
  }
  .story {
    display: grid;
    gap: 6px;
    max-width: 980px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .entry {
    display: grid;
    grid-template-columns: 2.25rem 200px minmax(0, 1fr);
    gap: 18px;
    align-items: center;
    padding: 10px 12px 10px 0;
    border-radius: var(--radius-lg);
    text-decoration: none;
    transition: background 0.2s var(--ease);
  }
  .entry:hover {
    background: var(--surface);
  }
  .num {
    color: var(--muted);
    font-size: var(--text-xl);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .still {
    display: block;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
  }
  .still img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .txt {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .ename {
    font-size: var(--text-lg);
    font-weight: 700;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .emeta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .badge {
    padding: 2px 10px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-pill);
    color: var(--accent);
    font-weight: 600;
  }
  .ov {
    display: -webkit-box;
    overflow: hidden;
    max-width: 68ch;
    color: var(--muted);
    font-size: var(--text-ui);
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .after {
    margin: 40px calc(var(--gutter-end) * -1) 0 calc(var(--gutter-start) * -1);
  }
  .after.alone {
    margin-top: 16px;
  }

  /* temática */
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(clamp(140px, 11vw, 190px), 1fr));
    gap: 32px 16px;
    margin: 0;
    padding: 16px 0 0;
    list-style: none;
  }

  @media (max-width: 719px) {
    .entry {
      grid-template-columns: 1.75rem 120px minmax(0, 1fr);
      gap: 12px;
    }
    .num {
      font-size: var(--text-lg);
    }
    .ov {
      display: none;
    }
  }
  @media (max-width: 599px) {
    .order {
      width: 100%;
    }
    .order button {
      flex: 1;
      padding: 0 8px;
      font-size: var(--text-sm);
      white-space: nowrap;
    }
    .inner {
      grid-template-columns: 88px minmax(0, 1fr);
      gap: 14px;
    }
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px 8px;
    }
  }
</style>
