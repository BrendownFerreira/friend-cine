<script lang="ts">
  import { CollectionKind, TITLE_NAME_MAX, type Collection } from '@friend-cine/shared';
  import { goto } from '$app/navigation';
  import { onMount, tick } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import KindPicker from '../../../lib/colecao/KindPicker.svelte';
  import { KIND_LABELS } from '../../../lib/colecao/items';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  let items = $state<Collection[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let name = $state('');
  let kind = $state<CollectionKind>('franchise');
  let creating = $state(false);
  let createError = $state('');
  let filling = $state(false);
  let notice = $state('');
  // no celular o formulário de criar fica recolhido atrás de um botão: quem chega quer ver a lista
  let newOpen = $state(false);
  async function openNew() {
    newOpen = !newOpen;
    if (!newOpen) return;
    await tick();
    document.getElementById('nova')?.focus();
  }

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

  // a coleção nasce vazia: o próximo passo é pôr títulos nela, na página dela
  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (creating || !name.trim()) return;
    creating = true;
    createError = '';
    try {
      const c = await apiCall('createCollection', { body: { names: { 'pt-BR': name.trim() }, kind } });
      await goto(`/admin/colecoes/${c.id}`);
    } catch (err) {
      createError = message(err);
      creating = false;
      await tick();
      document.getElementById('nova')?.focus({ preventScroll: true }); // o Criar ficou desabilitado durante o pedido
    }
  }

  async function fill() {
    filling = true;
    notice = '';
    try {
      const r = await apiCall('fillCollectionsFromTmdb', {});
      const n = r.collections.length;
      notice = r.added === 0 ? 'Nenhum título novo.' : `${count(r.added)} ${r.added === 1 ? 'entrou' : 'entraram'} em ${n} ${n === 1 ? 'coleção' : 'coleções'}.`;
      await load();
    } catch (err) {
      notice = message(err);
    } finally {
      filling = false;
    }
    await tick();
    if (document.activeElement === document.body) document.getElementById('buscar-tmdb')?.focus({ preventScroll: true });
  }
</script>

<svelte:head><title>Coleções | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <h1>Coleções</h1>
  <p class="lede">Crie, ordene e apague as coleções. Uma coleção junta títulos e também outras coleções, na ordem que você escolher. <a href="/colecoes">Ver como aparece no site</a>.</p>

  <div class="tools">
    <Button class="new-toggle" aria-expanded={newOpen} aria-controls="nova-form" onclick={openNew}>Nova coleção</Button>
    <form class="new" class:open={newOpen} id="nova-form" onsubmit={create}>
      <div class="field">
        <label for="nova">Nova coleção</label>
        <div class="row">
          <input id="nova" bind:value={name} maxlength={TITLE_NAME_MAX} autocomplete="off" placeholder="Ex.: Marvel" aria-describedby={createError ? 'nova-erro' : undefined} aria-invalid={createError ? 'true' : undefined} />
          <Button type="submit" variant="primary" loading={creating} disabled={!name.trim()}>Criar</Button>
        </div>
        {#if createError}<p id="nova-erro" class="alert" role="alert">{createError}</p>{/if}
      </div>
      <KindPicker id="nova-tipo" label="Tipo" value={kind} disabled={creating} onchange={(k) => (kind = k)} />
    </form>
    <Button id="buscar-tmdb" icon="refresh" onclick={fill} disabled={filling}>{filling ? 'Buscando…' : 'Buscar coleções no TMDB'}</Button>
  </div>
  <p class="status" role="status">{notice}</p>

  {#if loading}
    <div class="grid" aria-busy="true" aria-label="Carregando as coleções">
      {#each [0, 1, 2, 3, 4, 5] as i (i)}<div class="sk"><Skeleton height="100%" /></div>{/each}
    </div>
  {:else if loadError && items.length === 0}
    <ErrorState message={loadError} onretry={load} />
  {:else if items.length === 0}
    <EmptyState illustration="TelaVazia" icon="grid" title="Nenhuma coleção ainda." text="Crie uma acima ou busque no TMDB as coleções dos títulos do catálogo." />
  {:else}
    {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
    {#each groups as g (g.kind)}
      <section class="group" aria-labelledby="grupo-{g.kind}">
        <h2 id="grupo-{g.kind}">{KIND_LABELS[g.kind].many}</h2>
        <ul class="grid">
          {#each g.items as c (c.id)}
            <li>
              <a class="card" href={`/admin/colecoes/${c.id}`}>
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
    margin: 8px 0 28px;
    color: var(--muted);
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px 32px;
  }
  .new {
    display: grid;
    gap: 14px;
    flex: 1 1 320px;
    max-width: 560px;
  }
  .tools :global(.new-toggle) {
    display: none;
  }
  @media (max-width: 719px) {
    .tools {
      align-items: stretch;
    }
    .tools :global(.new-toggle) {
      display: inline-flex;
    }
    .new:not(.open) {
      display: none;
    }
  }
  .new label {
    display: block;
    margin-bottom: 6px;
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--muted);
  }
  .row {
    display: flex;
    gap: 8px;
  }
  input {
    flex: 1;
    min-width: 0;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  input::placeholder {
    color: var(--muted);
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .alert {
    margin-top: 8px;
    color: var(--bad);
  }
  .status {
    min-height: 1.5em;
    margin: 12px 0 20px;
    color: var(--muted);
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
    .tools > :global(.btn) {
      width: 100%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .card:hover .poster,
    .card:focus-visible .poster {
      transform: none;
    }
  }
</style>
