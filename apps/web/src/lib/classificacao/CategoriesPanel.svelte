<script lang="ts">
  import type { Category } from '@friend-cine/shared';
  import { onDestroy, onMount } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import Confirm from '../editor/Confirm.svelte';
  import Axis from './Axis.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import ErrorState from '../ui/ErrorState.svelte';
  import Skeleton from '../ui/Skeleton.svelte';
  import { countLabel, neighbourId, otherNames } from './classificacao';
  import NamesForm from './NamesForm.svelte';
  import { refocus } from './refocus';
  import Row from './Row.svelte';

  let { onnotice }: { onnotice: (text: string) => void } = $props();

  let items = $state<Category[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let editing = $state<number | null>(null);
  let deleting = $state<Category | null>(null);
  let busy = $state(false);
  let actionError = $state('');
  // o aviso do leitor de tela e o foco só valem se a aba ainda é esta (uma recarga pode chegar depois da troca)
  let alive = true;
  onDestroy(() => (alive = false));
  const say = (text: string) => alive && onnotice(text);

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');

  async function load() {
    try {
      items = (await apiCall('listCategories', {})).items;
      loadError = '';
    } catch (e) {
      loadError = message(e);
    } finally {
      loading = false;
    }
  }
  onMount(load);

  async function create(names: Category['names']) {
    actionError = '';
    const c = await apiCall('createCategory', { body: { names } });
    say(`Categoria "${c.name}" criada.`);
    await load();
  }
  async function rename(c: Category, names: Category['names']) {
    actionError = '';
    await apiCall('updateCategory', { params: { id: c.id }, body: { names } });
    say('Categoria renomeada.');
    await load();
    editing = null;
    if (alive) await refocus(`#editar-cat-${c.id}`);
  }
  async function move(c: Category, i: number, by: -1 | 1) {
    if (busy) return;
    busy = true;
    actionError = '';
    try {
      await apiCall('updateCategory', { params: { id: c.id }, body: { position: i + by } });
      say(`"${c.name}" ficou na posição ${i + by + 1}.`);
      await load();
    } catch (e) {
      actionError = `Não foi possível mover "${c.name}". ${message(e)}`;
    } finally {
      busy = false;
    }
    if (alive) await refocus(`#${by === -1 ? 'sobe' : 'desce'}-cat-${c.id}`, `#${by === -1 ? 'desce' : 'sobe'}-cat-${c.id}`);
  }
  async function destroy() {
    const c = deleting;
    if (!c) return;
    deleting = null;
    actionError = '';
    const next = neighbourId(items.map((x) => x.id), c.id);
    try {
      await apiCall('deleteCategory', { params: { id: c.id } });
    } catch (e) {
      actionError = `Não foi possível apagar "${c.name}". ${message(e)}`; // o foco volta sozinho ao Apagar (o diálogo fecha)
      return;
    }
    say(`Categoria "${c.name}" apagada.`);
    await load();
    if (alive) await refocus(...(next === null ? [] : [`#editar-cat-${next}`]));
  }
</script>

<Axis lede="Agrupam os títulos por tipo de coisa, como Anime ou Documentário. A ordem daqui é a ordem em que aparecem nos filtros.">

<div class="new">
  <h2>Nova categoria</h2>
  <NamesForm submitLabel="Criar categoria" clearOnDone onsubmit={create} />
</div>

{#if loading}
  <div class="skeletons" aria-busy="true" aria-label="Carregando as categorias">
    {#each [0, 1, 2] as i (i)}<Skeleton height="56px" />{/each}
  </div>
{:else if loadError && items.length === 0}
  <ErrorState message={loadError} onretry={load} />
{:else if items.length === 0}
  <EmptyState illustration="ListaVazia" icon="grid" title="Nenhuma categoria ainda." text="Crie a primeira acima. Ela aparece no catálogo, na Entrada e no editar do título." />
{:else}
  {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
  {#if actionError}<p class="alert" role="alert">{actionError}</p>{/if}
  <ul class="list" aria-label="Categorias">
    {#each items as c, i (c.id)}
      <Row editing={editing === c.id}>
        {#if editing === c.id}
          <NamesForm names={c.names} submitLabel="Salvar" focusFirst onsubmit={(n) => rename(c, n)} oncancel={() => ((editing = null), refocus(`#editar-cat-${c.id}`))} />
        {:else}
          <span class="name">{c.name}</span>
          {#each otherNames(c.names, c.name) as o (o.lang)}<span class="alt"><span class="lang">{o.lang}</span> <span lang={o.lang}>{o.text}</span></span>{/each}
          <span class="count" class:none={c.count === 0}>{countLabel(c.count)}</span>
        {/if}
        {#snippet actions()}
          <Button variant="ghost" id="sobe-cat-{c.id}" disabled={busy || i === 0} aria-label={`Subir ${c.name}`} onclick={() => move(c, i, -1)}>Subir</Button>
          <Button variant="ghost" id="desce-cat-{c.id}" disabled={busy || i === items.length - 1} aria-label={`Descer ${c.name}`} onclick={() => move(c, i, 1)}>Descer</Button>
          <Button variant="ghost" id="editar-cat-{c.id}" aria-label={`Renomear ${c.name}`} onclick={() => (editing = c.id)}>Renomear</Button>
          <Button variant="ghost" class="danger" aria-label={`Apagar ${c.name}`} onclick={() => (deleting = c)}>Apagar</Button>
        {/snippet}
      </Row>
    {/each}
  </ul>
{/if}

</Axis>

<Confirm
  open={deleting !== null}
  title={`Apagar a categoria "${deleting?.name ?? ''}"?`}
  text={`${deleting && deleting.count > 0 ? `Ela sai de ${countLabel(deleting.count)}, e os` : 'Os'} gêneros presos a ela ficam sem categoria. Os títulos continuam no catálogo. Esta ação não pode ser desfeita.`}
  confirmLabel="Apagar"
  danger
  onconfirm={destroy}
  oncancel={() => ((deleting = null), refocus())}
/>
