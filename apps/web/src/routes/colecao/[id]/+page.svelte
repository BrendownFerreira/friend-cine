<script lang="ts">
  import type { CollectionDetail, CollectionItem } from '@friend-cine/shared';
  import { goto } from '$app/navigation';
  import { onMount, tick } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import Confirm from '../../../lib/editor/Confirm.svelte';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  let { data }: { data: { id: number | null } } = $props();

  let col = $state<CollectionDetail | null>(null);
  let status = $state<'loading' | 'ok' | 'missing' | 'error'>('loading');
  let loadError = $state('');
  let name = $state('');
  let saving = $state(false);
  let nameError = $state('');
  let busy = $state(false);
  let actionError = $state('');
  let notice = $state('');
  let asking = $state(false);

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');
  const count = (n: number) => `${n} ${n === 1 ? 'título' : 'títulos'}`;
  // a tela de hoje lista e ordena só os títulos; as coleções filhas ficam no lugar delas entre os itens
  const titles = $derived(col?.items.flatMap((i) => (i.type === 'title' ? [i.title] : [])) ?? []);
  const toBody = (items: CollectionItem[]) =>
    items.map((i) => (i.type === 'title' ? { titleId: i.title.id, role: i.role } : { collectionId: i.collection.id, role: i.role }));

  async function load() {
    if (data.id === null) {
      status = 'missing';
      return;
    }
    try {
      col = await apiCall('getCollection', { params: { id: data.id } });
      name = col.name;
      status = 'ok';
    } catch (e) {
      status = e instanceof ApiClientError && e.code === 'NOT_FOUND' ? 'missing' : 'error';
      loadError = message(e);
    }
  }
  onMount(load);

  // o botão focado pode ter ficado desabilitado ou sumido (o foco vai ao body): só então o foco é movido
  async function refocus(pick: () => HTMLElement | null | undefined) {
    await tick();
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest('.list')) return;
    pick()?.focus({ preventScroll: true });
  }

  async function rename(e: SubmitEvent) {
    e.preventDefault();
    if (!col || saving || !name.trim() || name.trim() === col.name) return;
    saving = true;
    nameError = '';
    try {
      // troca só o nome pt-BR; os outros idiomas ficam
      const c = await apiCall('updateCollection', { params: { id: col.id }, body: { names: { ...col.names, 'pt-BR': name.trim() } } });
      col.names = c.names;
      col.name = c.name;
      name = c.name;
      notice = 'Nome salvo.';
    } catch (err) {
      nameError = message(err);
    } finally {
      saving = false;
    }
    await tick();
    document.getElementById('nome')?.focus({ preventScroll: true }); // o Salvar acabou de se desabilitar
  }

  // o foco fica no botão que acabou de mover, que agora está em outra linha
  async function move(index: number, by: -1 | 1) {
    const c = col;
    if (!c || busy) return;
    const ids = titles.map((t) => t.id);
    const id = ids[index] as number;
    ids.splice(index, 1);
    ids.splice(index + by, 0, id);
    let k = 0;
    const items = c.items.map((i) => (i.type === 'title' ? c.items.find((x) => x.type === 'title' && x.title.id === ids[k++])! : i));
    busy = true;
    actionError = '';
    try {
      await apiCall('updateCollection', { params: { id: c.id }, body: { items: toBody(items) } });
      c.items = items;
      notice = `Posição ${index + by + 1} de ${ids.length}.`;
      busy = false; // os botões só voltam a aceitar foco com busy desligado
      const q = (d: number) => document.querySelector<HTMLElement>(`[data-move="${id}-${d}"]:not(:disabled)`);
      await refocus(() => q(by) ?? q(-by)); // no topo ou no fim, a direção oposta é a reserva
    } catch (err) {
      actionError = message(err);
    } finally {
      busy = false;
    }
  }

  async function remove(id: number) {
    const c = col;
    if (!c || busy) return;
    const at = titles.findIndex((x) => x.id === id);
    const t = titles[at];
    if (!t) return;
    const near = titles[at + 1] ?? titles[at - 1];
    busy = true;
    actionError = '';
    try {
      await apiCall('updateTitle', { params: { id }, body: { collections: t.collections.filter((x) => x.id !== c.id).map((x) => ({ id: x.id, role: x.role })) } });
      c.items = c.items.filter((x) => !(x.type === 'title' && x.title.id === id));
      c.count = titles.length;
      notice = `${t.name} saiu da coleção.`;
      busy = false;
      await refocus(() => (near ? document.querySelector<HTMLElement>(`[data-remove="${near.id}"]`) : document.getElementById('titulo-colecao')));
    } catch (err) {
      actionError = message(err);
    } finally {
      busy = false;
    }
  }

  async function destroy() {
    if (!col) return;
    asking = false;
    busy = true;
    try {
      await apiCall('deleteCollection', { params: { id: col.id } });
      await goto('/colecoes');
    } catch (err) {
      actionError = message(err);
      busy = false;
    }
  }
</script>

<svelte:head><title>{col ? `${col.name} | ` : ''}Coleção | Friend Cine</title></svelte:head>

<div class="page-top page-x wrap">
  <p class="back"><a href="/colecoes">Coleções</a></p>

  {#if status === 'loading'}
    <div aria-busy="true" aria-label="Carregando a coleção"><Skeleton height="160px" /></div>
  {:else if status === 'missing'}
    <EmptyState icon="grid" title="Coleção não encontrada." text="Ela pode ter sido apagada.">
      <Button href="/colecoes">Ver as coleções</Button>
    </EmptyState>
  {:else if status === 'error' || !col}
    <ErrorState message={loadError} onretry={load} />
  {:else}
    <header class="head">
      <span class="cover">
        {#if col.posterUrl}<img src={col.posterUrl} alt="" />{:else}<span class="fallback" aria-hidden="true">{col.name}</span>{/if}
      </span>
      <div class="info">
        <h1 id="titulo-colecao" class="visually-hidden" tabindex="-1">{col.name}</h1>
        <form onsubmit={rename}>
          <label for="nome">Nome da coleção</label>
          <div class="row">
            <input id="nome" bind:value={name} maxlength="200" autocomplete="off" aria-invalid={nameError ? 'true' : undefined} aria-describedby={nameError ? 'nome-erro' : undefined} />
            <Button type="submit" loading={saving} disabled={!name.trim() || name.trim() === col.name}>Salvar</Button>
          </div>
          {#if nameError}<p id="nome-erro" class="alert" role="alert">{nameError}</p>{/if}
        </form>
        <p class="count">{count(titles.length)}</p>
        <div class="danger"><Button variant="ghost" onclick={() => (asking = true)} disabled={busy}>Apagar coleção</Button></div>
      </div>
    </header>

    {#if actionError}<p class="alert" role="alert">{actionError}</p>{/if}

    {#if titles.length === 0}
      <EmptyState icon="grid" title="Nenhum título nesta coleção." text="Adicione títulos pela tela de edição de cada um." />
    {:else}
      <ol class="list">
        {#each titles as t, i (t.id)}
          <li class="item">
            <span class="pos" aria-hidden="true">{i + 1}</span>
            <span class="thumb">{#if t.posterUrl}<img src={t.posterUrl} alt="" loading="lazy" />{/if}</span>
            <a class="title" href={`/titulo/${t.id}`}>{t.name}{#if t.year}<span class="year">({t.year})</span>{/if}</a>
            <span class="acts">
              <Button variant="ghost" data-move="{t.id}--1" disabled={busy || i === 0} aria-label={`Subir ${t.name}`} onclick={() => move(i, -1)}>Subir</Button>
              <Button variant="ghost" data-move="{t.id}-1" disabled={busy || i === titles.length - 1} aria-label={`Descer ${t.name}`} onclick={() => move(i, 1)}>Descer</Button>
              <Button variant="ghost" data-remove={t.id} disabled={busy} aria-label={`Tirar ${t.name} da coleção`} onclick={() => remove(t.id)}>Tirar da coleção</Button>
            </span>
          </li>
        {/each}
      </ol>
    {/if}
  {/if}
</div>

<p class="visually-hidden" role="status">{notice}</p>

<Confirm
  open={asking}
  title="Apagar esta coleção?"
  text="Os títulos continuam no catálogo, só deixam de estar agrupados. Esta ação não pode ser desfeita."
  confirmLabel="Apagar"
  danger
  onconfirm={destroy}
  oncancel={() => (asking = false)}
/>

<style>
  .wrap {
    padding-bottom: 96px;
  }
  .back {
    margin-bottom: 20px;
    font-size: var(--text-sm);
  }
  .head {
    display: grid;
    grid-template-columns: 140px minmax(0, 1fr);
    gap: 24px;
    align-items: start;
    margin-bottom: 32px;
  }
  .cover {
    display: block;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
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
    color: var(--muted);
    font-weight: 700;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .info {
    max-width: 560px;
  }
  label {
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
    font-size: var(--text-lg);
    font-weight: 700;
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .count {
    margin-top: 12px;
    color: var(--muted);
  }
  .danger {
    margin-top: 12px;
  }
  .alert {
    margin: 8px 0 16px;
    color: var(--bad);
  }
  .list {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: grid;
    grid-template-columns: 28px 48px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .pos {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .thumb {
    display: block;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: 4px;
    background: var(--raised);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .title {
    font-weight: 600;
    text-decoration: none;
    overflow-wrap: anywhere;
  }
  .year {
    margin-left: 6px;
    color: var(--muted);
    font-weight: 400;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
  }
  @media (max-width: 599px) {
    .head {
      grid-template-columns: 96px minmax(0, 1fr);
      gap: 16px;
    }
    .row {
      flex-wrap: wrap;
    }
    input {
      flex-basis: 100%;
    }
    .item {
      grid-template-columns: 24px 40px minmax(0, 1fr);
    }
    .acts {
      grid-column: 1 / -1;
      justify-content: flex-start;
    }
  }
</style>
