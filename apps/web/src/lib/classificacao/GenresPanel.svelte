<script lang="ts">
  import type { Category, Genre } from '@friend-cine/shared';
  import { onDestroy, onMount } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import { genreLabel } from '../catalogo/genre-tree';
  import Confirm from '../editor/Confirm.svelte';
  import Axis from './Axis.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import ErrorState from '../ui/ErrorState.svelte';
  import Skeleton from '../ui/Skeleton.svelte';
  import { countLabel, genreRows, neighbourId, otherNames, parentChoices } from './classificacao';
  import NamesForm from './NamesForm.svelte';
  import { refocus } from './refocus';
  import Row from './Row.svelte';

  let { onnotice }: { onnotice: (text: string) => void } = $props();

  type Form = { kind: 'child' | 'edit'; id: number; parentId: number | null; categoryId: number | null };

  let genres = $state<Genre[]>([]);
  let categories = $state<Category[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let form = $state<Form | null>(null);
  let top = $state<{ categoryId: number | null }>({ categoryId: null });
  let deleting = $state<Genre | null>(null);
  let actionError = $state('');
  // o aviso do leitor de tela e o foco só valem se a aba ainda é esta (uma recarga pode chegar depois da troca)
  let alive = true;
  onDestroy(() => (alive = false));
  const say = (text: string) => alive && onnotice(text);

  const rows = $derived(genreRows(genres));
  const categoryName = (id: number | null) => categories.find((c) => c.id === id)?.name;
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');

  async function load() {
    try {
      [genres, categories] = await Promise.all([apiCall('listGenres', {}).then((r) => r.items), apiCall('listCategories', {}).then((r) => r.items)]);
      loadError = '';
    } catch (e) {
      loadError = message(e);
    } finally {
      loading = false;
    }
  }
  onMount(load);

  async function createTop(names: Genre['names']) {
    actionError = '';
    const g = await apiCall('createGenre', { body: { names, ...(top.categoryId !== null && { categoryId: top.categoryId }) } });
    say(`Gênero "${g.name}" criado.`);
    await load();
  }
  async function createChild(names: Genre['names']) {
    actionError = '';
    const f = form!;
    const g = await apiCall('createGenre', { body: { names, parentId: f.id, ...(f.categoryId !== null && { categoryId: f.categoryId }) } });
    say(`Gênero "${g.name}" criado dentro de "${genres.find((x) => x.id === f.id)?.name}".`);
    await load();
    form = null;
    if (alive) await refocus(`#filho-gen-${f.id}`);
  }
  async function save(names: Genre['names']) {
    actionError = '';
    const f = form!;
    await apiCall('updateGenre', { params: { id: f.id }, body: { names, parentId: f.parentId, categoryId: f.categoryId } });
    say('Gênero salvo.');
    await load();
    form = null;
    if (alive) await refocus(`#editar-gen-${f.id}`);
  }
  async function destroy() {
    const g = deleting;
    if (!g) return;
    deleting = null;
    actionError = '';
    const next = neighbourId(rows.map((r) => r.genre.id), g.id);
    try {
      await apiCall('deleteGenre', { params: { id: g.id } });
    } catch (e) {
      actionError = `Não foi possível apagar "${g.name}". ${message(e)}`; // o foco volta sozinho ao Apagar (o diálogo fecha)
      return;
    }
    say(`Gênero "${g.name}" apagado.`);
    await load();
    if (alive) await refocus(...(next === null ? [] : [`#editar-gen-${next}`]));
  }
  const closeForm = (id: number, button: string) => () => {
    form = null;
    refocus(`#${button}-gen-${id}`);
  };
  const childrenOf = (g: Genre) => genres.filter((x) => x.parentId === g.id).length;
</script>

{#snippet categoryField(s: { categoryId: number | null }, id: string)}
  <div class="field">
    <label for="cat-{id}">Categoria</label>
    <select id="cat-{id}" bind:value={s.categoryId}>
      <option value={null}>Nenhuma</option>
      {#each categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
    </select>
  </div>
{/snippet}

<Axis lede="Gêneros se organizam em árvore: Isekai pode ficar dentro de Fantasia. Presos a uma categoria, só aparecem para os títulos dela.">

<div class="new">
  <h2>Novo gênero</h2>
  <NamesForm submitLabel="Criar gênero" clearOnDone onsubmit={createTop}>
    {@render categoryField(top, 'novo')}
  </NamesForm>
</div>

{#if loading}
  <div class="skeletons" aria-busy="true" aria-label="Carregando os gêneros">
    {#each [0, 1, 2, 3] as i (i)}<Skeleton height="56px" />{/each}
  </div>
{:else if loadError && genres.length === 0}
  <ErrorState message={loadError} onretry={load} />
{:else if genres.length === 0}
  <EmptyState illustration="ListaVazia" icon="grid" title="Nenhum gênero ainda." text="Crie o primeiro acima, ou deixe o TMDB sugerir quando classificar um título." />
{:else}
  {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
  {#if actionError}<p class="alert" role="alert">{actionError}</p>{/if}
  <ul class="list" aria-label="Gêneros">
    {#each rows as { genre: g, depth } (g.id)}
      <Row {depth} editing={form?.kind === 'edit' && form.id === g.id}>
        {#if form?.kind === 'edit' && form.id === g.id}
          <NamesForm names={g.names} submitLabel="Salvar" focusFirst onsubmit={save} oncancel={closeForm(g.id, 'editar')}>
            <div class="field">
              <label for="pai-form">Dentro de</label>
              <select id="pai-form" bind:value={form.parentId}>
                <option value={null}>Nenhum, no nível principal</option>
                {#each parentChoices(genres, g.id) as p (p.id)}<option value={p.id}>{genreLabel(p, genres)}</option>{/each}
              </select>
            </div>
            {@render categoryField(form, 'form')}
          </NamesForm>
        {:else}
          <span class="name">{g.name}</span>
          {#if g.parentId !== null}<span class="visually-hidden">, dentro de {genres.find((x) => x.id === g.parentId)?.name}</span>{/if}
          {#each otherNames(g.names, g.name) as o (o.lang)}<span class="alt"><span class="lang">{o.lang}</span> <span lang={o.lang}>{o.text}</span></span>{/each}
          {#if categoryName(g.categoryId)}<span class="pill">{categoryName(g.categoryId)}</span>{/if}
          <span class="count" class:none={g.count === 0}>{countLabel(g.count)}</span>
        {/if}
        {#snippet actions()}
          <Button variant="ghost" id="filho-gen-{g.id}" aria-label={`Novo filho de ${g.name}`} onclick={() => (form = { kind: 'child', id: g.id, parentId: g.id, categoryId: g.categoryId })}>Novo filho</Button>
          <Button variant="ghost" id="editar-gen-{g.id}" aria-label={`Editar ${g.name}`} onclick={() => (form = { kind: 'edit', id: g.id, parentId: g.parentId, categoryId: g.categoryId })}>Editar</Button>
          <Button variant="ghost" class="danger" aria-label={`Apagar ${g.name}`} onclick={() => (deleting = g)}>Apagar</Button>
        {/snippet}
      </Row>
      {#if form?.kind === 'child' && form.id === g.id}
        <Row depth={depth + 1} editing>
          <h3 class="child-title">Novo gênero dentro de {g.name}</h3>
          <NamesForm submitLabel="Criar gênero" focusFirst onsubmit={createChild} oncancel={closeForm(g.id, 'filho')}>
            {@render categoryField(form, 'form')}
          </NamesForm>
        </Row>
      {/if}
    {/each}
  </ul>
{/if}

</Axis>

<Confirm
  open={deleting !== null}
  title={`Apagar o gênero "${deleting?.name ?? ''}"?`}
  text={`${deleting && deleting.count > 0 ? `Ele sai de ${countLabel(deleting.count)}. ` : ''}${deleting && childrenOf(deleting) > 0 ? 'Os gêneros dentro dele passam para o nível principal. ' : ''}Os títulos continuam no catálogo. Esta ação não pode ser desfeita.`}
  confirmLabel="Apagar"
  danger
  onconfirm={destroy}
  oncancel={() => ((deleting = null), refocus())}
/>

<style>
  .child-title {
    margin-bottom: 12px;
    font-size: var(--text-md);
  }
  .pill {
    margin-inline-start: 12px;
    padding: 2px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--raised);
    font-size: var(--text-sm);
  }
</style>
