<script lang="ts">
  import type { Tag } from '@friend-cine/shared';
  import { onDestroy, onMount } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import Confirm from '../editor/Confirm.svelte';
  import Axis from './Axis.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import ErrorState from '../ui/ErrorState.svelte';
  import Skeleton from '../ui/Skeleton.svelte';
  import { countLabel, matchesName, neighbourId, otherNames } from './classificacao';
  import NamesForm from './NamesForm.svelte';
  import { refocus } from './refocus';
  import Row from './Row.svelte';

  let { onnotice }: { onnotice: (text: string) => void } = $props();

  let items = $state<Tag[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let q = $state('');
  let editing = $state<number | null>(null);
  let deleting = $state<Tag | null>(null);
  let actionError = $state('');
  // o aviso do leitor de tela e o foco só valem se a aba ainda é esta (uma recarga pode chegar depois da troca)
  let alive = true;
  onDestroy(() => (alive = false));
  const say = (text: string) => alive && onnotice(text);

  const shown = $derived(items.filter((t) => matchesName(t.names, q)));
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');

  async function load() {
    try {
      items = (await apiCall('listTags', {})).items;
      loadError = '';
    } catch (e) {
      loadError = message(e);
    } finally {
      loading = false;
    }
  }
  onMount(load);

  async function rename(t: Tag, names: Tag['names']) {
    actionError = '';
    await apiCall('updateTag', { params: { id: t.id }, body: { names } });
    say('Tag renomeada.');
    await load();
    editing = null;
    if (alive) await refocus(`#editar-tag-${t.id}`);
  }
  async function destroy() {
    const t = deleting;
    if (!t) return;
    deleting = null;
    actionError = '';
    const next = neighbourId(shown.map((x) => x.id), t.id);
    try {
      await apiCall('deleteTag', { params: { id: t.id } });
    } catch (e) {
      actionError = `Não foi possível apagar "${t.name}". ${message(e)}`; // o foco volta sozinho ao Apagar (o diálogo fecha)
      return;
    }
    say(`Tag "${t.name}" apagada.`);
    await load();
    if (alive) await refocus(...(next === null ? [] : [`#editar-tag-${next}`]));
  }
</script>

<Axis lede="Etiquetas livres dos títulos, como Verão ou Isolamento. As que não estão em nenhum título continuam aqui, com os nomes que você acertou, até você apagar.">

{#if loading}
  <div class="skeletons" aria-busy="true" aria-label="Carregando as tags">
    {#each [0, 1, 2, 3] as i (i)}<Skeleton height="56px" />{/each}
  </div>
{:else if loadError && items.length === 0}
  <ErrorState message={loadError} onretry={load} />
{:else if items.length === 0}
  <EmptyState illustration="ListaVazia" icon="grid" title="Nenhuma tag ainda." text="Elas nascem quando você etiqueta um título, em Editar, ou aceita uma palavra-chave do TMDB." />
{:else}
  <div class="filter">
    <label for="filtro-tags">Filtrar tags</label>
    <input id="filtro-tags" type="search" bind:value={q} autocomplete="off" />
    <p class="hint" role="status">{q.trim() ? `${shown.length} de ${items.length} tags` : `${items.length} ${items.length === 1 ? 'tag' : 'tags'}`}</p>
  </div>
  {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
  {#if actionError}<p class="alert" role="alert">{actionError}</p>{/if}
  {#if shown.length === 0}
    <EmptyState illustration="Busca" title="Nenhuma tag com esse nome." text="Confira a escrita ou limpe o filtro." />
  {:else}
    <ul class="list" aria-label="Tags">
      {#each shown as t (t.id)}
        <Row editing={editing === t.id}>
          {#if editing === t.id}
            <NamesForm names={t.names} submitLabel="Salvar" focusFirst onsubmit={(n) => rename(t, n)} oncancel={() => ((editing = null), refocus(`#editar-tag-${t.id}`))} />
          {:else}
            <span class="name">{t.name}</span>
            {#each otherNames(t.names, t.name) as o (o.lang)}<span class="alt"><span class="lang">{o.lang}</span> <span lang={o.lang}>{o.text}</span></span>{/each}
            <span class="count" class:none={t.count === 0}>{countLabel(t.count)}</span>
          {/if}
          {#snippet actions()}
            <Button variant="ghost" id="editar-tag-{t.id}" aria-label={`Renomear ${t.name}`} onclick={() => (editing = t.id)}>Renomear</Button>
            <Button variant="ghost" class="danger" aria-label={`Apagar ${t.name}`} onclick={() => (deleting = t)}>Apagar</Button>
          {/snippet}
        </Row>
      {/each}
    </ul>
  {/if}
{/if}

</Axis>

<Confirm
  open={deleting !== null}
  title={`Apagar a tag "${deleting?.name ?? ''}"?`}
  text={`${deleting && deleting.count > 0 ? `Ela sai de ${countLabel(deleting.count)}. ` : ''}Os títulos continuam no catálogo. Esta ação não pode ser desfeita.`}
  confirmLabel="Apagar"
  danger
  onconfirm={destroy}
  oncancel={() => ((deleting = null), refocus())}
/>

<style>
  .filter {
    max-width: 640px;
    margin-bottom: 20px;
  }
  .filter label {
    display: block;
    margin-bottom: 6px;
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--muted);
  }
  .filter input {
    width: 100%;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  .hint {
    min-height: 1.5em;
    margin-top: 6px;
    font-size: var(--text-sm);
    color: var(--muted);
  }
</style>
