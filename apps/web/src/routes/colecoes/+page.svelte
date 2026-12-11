<script lang="ts">
  import { CollectionKind, type Collection } from '@friend-cine/shared';
  import { onMount } from 'svelte';
  import { ApiClientError, apiCall } from '../../lib/api';
  import Can from '../../lib/auth/Can.svelte';
  import { KIND_LABELS } from '../../lib/colecao/items';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../lib/ui/Skeleton.svelte';

  let items = $state<Collection[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');
  const count = (n: number) => `${n} ${n === 1 ? 'título' : 'títulos'}`;
  // só as raízes: as coleções de dentro aparecem na página da coleção que as contém
  const groups = $derived(CollectionKind.options.map((k) => ({ kind: k, items: items.filter((c) => c.kind === k) })).filter((g) => g.items.length));

  async function load() {
    try {
      items = (await apiCall('listCollections', { query: { pageSize: 200, root: '1' } })).items;
      loadError = '';
    } catch (e) {
      loadError = message(e);
    } finally {
      loading = false;
    }
  }
  onMount(load);
</script>

<svelte:head><title>Coleções | Friend Cine</title></svelte:head>

<div class="page-top page-x wrap">
  <h1>Coleções</h1>
  <p class="lede">Universos, franquias e sagas: os títulos que andam juntos, na ordem em que fazem sentido.</p>
  <Can permission="collections.manage">
    <p class="manage"><Button icon="gear" href="/admin/colecoes">Gerenciar as coleções</Button></p>
  </Can>

  {#if loading}
    <div class="grid" aria-busy="true" aria-label="Carregando as coleções">
      {#each [0, 1, 2, 3, 4, 5] as i (i)}<div class="sk"><Skeleton height="100%" /></div>{/each}
    </div>
  {:else if loadError && items.length === 0}
    <ErrorState message={loadError} onretry={load} />
  {:else if items.length === 0}
    <EmptyState illustration="TelaVazia" icon="grid" title="Nenhuma coleção ainda." text="Quando alguém criar uma coleção, ela aparece aqui." />
  {:else}
    {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
    {#each groups as g (g.kind)}
      <section class="group" aria-labelledby="grupo-{g.kind}">
        <h2 id="grupo-{g.kind}">{KIND_LABELS[g.kind].many}</h2>
        <ul class="grid">
          {#each g.items as c (c.id)}
            <li>
              <a class="card" href={`/colecao/${c.id}`}>
                <span class="poster">
                  {#if c.posterUrl}<img src={c.posterUrl} alt="" loading="lazy" draggable="false" />{:else}<span class="fallback" aria-hidden="true">{c.name}</span>{/if}
                </span>
                <span class="name">{c.name}</span>
                <span class="count">{count(c.count)}</span>
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</div>

<style>
  .wrap {
    padding-bottom: 96px;
  }
  .lede {
    max-width: 62ch;
    margin: 8px 0 20px;
    color: var(--muted);
  }
  .manage {
    margin-bottom: 20px;
  }
  .alert {
    margin-top: 8px;
    color: var(--bad);
  }
  .group + .group {
    margin-top: 48px;
  }
  h2 {
    margin-bottom: 14px;
    font-size: var(--text-lg);
    letter-spacing: -0.015em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(clamp(140px, 11vw, 190px), 1fr));
    gap: 24px 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .sk {
    aspect-ratio: 2 / 3;
  }
  .card {
    display: grid;
    gap: 4px;
    text-decoration: none;
  }
  .poster {
    position: relative;
    display: block;
    aspect-ratio: 2 / 3;
    margin-bottom: 4px;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    transition:
      transform 0.2s var(--ease),
      box-shadow 0.2s var(--ease);
  }
  .card:hover .poster,
  .card:focus-visible .poster {
    transform: scale(1.04);
    box-shadow: var(--shadow-float);
  }
  .card:focus-visible {
    outline: none;
  }
  .card:focus-visible .poster {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 12px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .name {
    overflow: hidden;
    font-size: var(--text-ui);
    font-weight: 600;
    line-height: 1.3;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .count {
    font-size: var(--text-sm);
    color: var(--muted);
  }
  @media (max-width: 599px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px 12px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .card:hover .poster,
    .card:focus-visible .poster {
      transform: none;
    }
  }
</style>
