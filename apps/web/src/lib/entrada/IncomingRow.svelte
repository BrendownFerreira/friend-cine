<script lang="ts">
  import type { TitleKind } from '@friend-cine/shared';
  import { ApiClientError, apiCall } from '../api';
  import { genreLabel, genreOptions } from '../catalogo/genre-tree';
  import Button from '../ui/Button.svelte';
  import ChipInput from '../ui/ChipInput.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { existingOf, hasEpisode, type Catalog, type ExistingTitle, type Row } from './incoming-view';
  import { withSuggestion } from './suggest';

  type Props = { row: Row; catalog: Catalog | null; disabled: boolean };
  let { row = $bindable(), catalog, disabled }: Props = $props();

  const uid = $props.id();
  const kinds: { value: TitleKind; label: string }[] = [
    { value: 'movie', label: 'Filme' },
    { value: 'series', label: 'Série' },
    { value: 'other', label: 'Outro' },
  ];
  const kindLabel = (k: TitleKind | null) => kinds.find((o) => o.value === k)?.label ?? '';

  let q = $state('');
  let results = $state<(ExistingTitle & { year: number | null })[]>([]);
  let searched = $state(false);
  let searching = $state(false);
  let searchError = $state('');
  const locked = $derived(disabled || row.status === 'busy');

  async function search() {
    const term = q.trim();
    if (!term) return;
    searching = true;
    searchError = '';
    try {
      const page = await apiCall('listTitles', { query: { q: term, pageSize: 8 } });
      results = page.items;
      searched = true;
    } catch (e) {
      searchError = e instanceof ApiClientError ? e.message : 'A busca falhou.';
    } finally {
      searching = false;
    }
  }
  function setMode(mode: Row['mode']) {
    row.mode = mode;
    if (mode === 'existing' && !q) {
      q = row.title;
      void search();
    }
  }
  function choose(t: (typeof results)[number]) {
    Object.assign(row, existingOf(t), { title: t.name });
  }
  // o TMDB sugere ao marcar "Usar dados do TMDB"; o que o dono já tirou ou pôs não some, só o que faltava entra
  let suggesting = $state(false);
  async function toggleTmdb() {
    if (!row.useTmdb) return;
    suggesting = true;
    const { kind, categories, genres } = await withSuggestion($state.snapshot(row));
    Object.assign(row, { kind, categories, genres });
    suggesting = false;
  }

  // ChipInput trabalha com rótulos; a linha guarda ids
  const catLabels = $derived(new Map((catalog?.categories ?? []).map((c) => [c.id, c.name])));
  const genLabels = $derived(new Map((catalog?.genres ?? []).map((g) => [g.id, genreLabel(g, catalog!.genres)])));
  const catOptions = $derived((catalog?.categories ?? []).map((c) => ({ label: c.name })));
  const genOptions = $derived(catalog ? genreOptions(catalog.genres, row.categories).map((g) => ({ label: genLabels.get(g.id)! })) : []);
  const idsOf = (labels: string[], names: Map<number, string>) => labels.flatMap((l) => [...names].find(([, n]) => n === l)?.[0] ?? []);
  const labelsOf = (ids: number[], names: Map<number, string>) => ids.flatMap((id) => names.get(id) ?? []);
  const readOnly = $derived({ cats: labelsOf(row.titleCategories, catLabels), gens: labelsOf(row.titleGenres, genLabels) });
  const chosenName = $derived(row.titleId === null ? '' : (results.find((r) => r.id === row.titleId)?.name ?? row.title));
</script>

<li class="row" class:selected={row.selected} data-incoming-row>
  <label class="check">
    <input type="checkbox" bind:checked={row.selected} disabled={locked} aria-label={`Selecionar ${row.filename}`} />
  </label>

  <div class="file">
    <p class="name" title={row.filename}>{row.filename}</p>
    <p class="size">{row.sizeLabel}</p>
    {#if row.status === 'busy'}
      <p class="state"><Spinner size={16} /> Classificando</p>
    {:else if row.status === 'error'}
      <p class="state bad" role="alert">{row.message}</p>
    {/if}
  </div>

  <fieldset class="fields" disabled={locked}>
    <legend class="visually-hidden">Classificação de {row.filename}</legend>

    <div class="modes" role="radiogroup" aria-label="Destino">
      <label><input type="radio" name="{uid}-mode" checked={row.mode === 'new'} onchange={() => setMode('new')} /><span>Título novo</span></label>
      <label><input type="radio" name="{uid}-mode" checked={row.mode === 'existing'} onchange={() => setMode('existing')} /><span>Título existente</span></label>
    </div>

    {#if row.mode === 'new'}
      <div class="grid">
        <div class="field name-f">
          <label for="{uid}-t">Nome do título</label>
          <input id="{uid}-t" bind:value={row.title} maxlength="200" autocomplete="off" />
        </div>
        <div class="field year-f">
          <label for="{uid}-y">Ano</label>
          <input id="{uid}-y" bind:value={row.year} inputmode="numeric" maxlength="4" autocomplete="off" />
        </div>
        <div class="field kind-f">
          <span class="lbl" id="{uid}-k">Formato</span>
          <div class="kinds" role="group" aria-labelledby="{uid}-k">
            {#each kinds as k (k.value)}
              <button type="button" aria-pressed={row.kind === k.value} onclick={() => (row.kind = k.value)}>{k.label}</button>
            {/each}
          </div>
        </div>
      </div>
      {#if row.tmdb}
        <label class="tmdb">
          <input type="checkbox" bind:checked={row.useTmdb} onchange={toggleTmdb} />
          <span>Usar dados do TMDB: {row.tmdb.name}{row.tmdb.year ? ` (${row.tmdb.year})` : ''}</span>
          {#if suggesting}<Spinner size={16} />{/if}
        </label>
      {/if}
      {#if catalog}
        <div class="field">
          <ChipInput id="{uid}-cat" label="Categorias" bind:values={() => labelsOf(row.categories, catLabels), (v) => (row.categories = idsOf(v, catLabels))} suggestions={catOptions} allowCreate={false} describedby="{uid}-cg-h" />
        </div>
        <div class="field">
          <ChipInput id="{uid}-gen" label="Gêneros" bind:values={() => labelsOf(row.genres, genLabels), (v) => (row.genres = idsOf(v, genLabels))} suggestions={genOptions} allowCreate={false} describedby="{uid}-cg-h" />
        </div>
        <p id="{uid}-cg-h" class="hint">
          {row.useTmdb && row.tmdb ? 'Sugeridos pelo TMDB. Tire o que não serve antes de classificar.' : 'Opcionais. Dá para ajustar depois, em Editar.'}
        </p>
      {:else}
        <p class="msg">Não foi possível carregar categorias e gêneros. O arquivo ainda pode ser classificado.</p>
      {/if}
    {:else}
      <div class="field">
        <label for="{uid}-q">Buscar nos títulos</label>
        <div class="search">
          <input id="{uid}-q" type="search" bind:value={q} maxlength="120" autocomplete="off" placeholder="Nome do título" onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), void search())} />
          <Button variant="secondary" icon="search" loading={searching} onclick={search}>Buscar</Button>
        </div>
      </div>
      {#if searchError}<p class="msg bad" role="alert">{searchError}</p>{/if}
      {#if row.titleId !== null}
        <div class="picked" role="status">
          <p>Título escolhido: <strong>{chosenName}</strong></p>
          <dl class="was">
            <div><dt>Formato</dt><dd>{kindLabel(row.titleKind)}</dd></div>
            <div>
              <dt>Categorias</dt>
              <dd>{#each readOnly.cats as c (c)}<span class="tag">{c}</span>{:else}<span class="none">Nenhuma</span>{/each}</dd>
            </div>
            <div>
              <dt>Gêneros</dt>
              <dd>{#each readOnly.gens as g (g)}<span class="tag">{g}</span>{:else}<span class="none">Nenhum</span>{/each}</dd>
            </div>
          </dl>
        </div>
      {/if}
      {#if searched && !searching}
        {#if results.length}
          <ul class="results" aria-label="Resultados da busca">
            {#each results as t (t.id)}
              <li>
                <button type="button" aria-pressed={row.titleId === t.id} onclick={() => choose(t)}>
                  <span class="rn">{t.name}</span>
                  <span class="rm">{t.year ?? 'Sem ano'}</span>
                  <span class="rm">{kindLabel(t.kind)}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="msg">Nenhum título com esse nome. Use "Título novo" para criar.</p>
        {/if}
      {/if}
    {/if}

    {#if hasEpisode(row)}
      <div class="ep">
        <div class="field">
          <label for="{uid}-s">Temporada</label>
          <input id="{uid}-s" bind:value={row.season} inputmode="numeric" maxlength="3" autocomplete="off" />
        </div>
        <div class="field">
          <label for="{uid}-e">Episódio</label>
          <input id="{uid}-e" bind:value={row.episode} inputmode="numeric" maxlength="4" autocomplete="off" />
        </div>
      </div>
    {/if}
  </fieldset>
</li>

<style>
  .row {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr);
    gap: 4px 8px;
    padding: 20px 16px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--surface);
  }
  .row.selected {
    border-color: color-mix(in srgb, var(--text) 45%, var(--line));
  }
  .check {
    display: grid;
    place-items: start center;
    width: 44px;
    height: 44px;
    cursor: pointer;
  }
  .check input {
    align-self: center;
  }
  input[type='checkbox'],
  input[type='radio'] {
    width: 20px;
    height: 20px;
    accent-color: var(--text);
  }
  .name {
    overflow-wrap: anywhere;
    font-weight: 700;
    line-height: 1.3;
  }
  .size {
    margin-top: 2px;
    color: var(--muted);
    font-size: 0.9375rem;
    font-variant-numeric: tabular-nums;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .bad {
    color: var(--bad);
  }
  .fields {
    display: grid;
    grid-column: 1 / -1;
    gap: 14px;
    min-width: 0;
    margin: 12px 0 0;
    padding: 0;
    border: 0;
  }
  .modes {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 20px;
  }
  .modes label,
  .tmdb {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    cursor: pointer;
  }
  .grid,
  .ep {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .ep {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .field {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .field > label,
  .lbl {
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .field input {
    width: 100%;
    min-width: 0;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  .field input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .search {
    display: flex;
    gap: 8px;
  }
  .search input {
    flex: 1;
  }
  .kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .kinds button {
    min-height: var(--tap);
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: 99px;
    background: var(--raised);
    color: var(--text);
    cursor: pointer;
  }
  .kinds button[aria-pressed='true'] {
    border-color: var(--text);
    background: var(--text);
    color: var(--bg);
    font-weight: 700;
  }
  .msg {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .hint {
    margin-top: -6px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .fields :global(.chips > label) {
    font-size: 0.9375rem;
  }
  .picked {
    display: grid;
    gap: 10px;
  }
  .picked > p {
    color: var(--ok);
  }
  /* classificação do título existente: só leitura, por isso sem borda de controle */
  .was {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 12px 14px;
    border-radius: var(--radius);
    background: var(--raised);
  }
  .was > div {
    display: grid;
    gap: 4px 12px;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    align-items: baseline;
  }
  .was dt {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .was dd {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
  }
  .tag {
    padding: 2px 10px;
    border: 1px solid var(--line);
    border-radius: 99px;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .none {
    color: var(--muted);
  }
  .results {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .results button {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 16px;
    width: 100%;
    min-height: var(--tap);
    padding: 6px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  .results button[aria-pressed='true'] {
    border-color: var(--ok);
  }
  .rn {
    font-weight: 600;
  }
  .rm {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  @container (min-width: 760px) {
    .row {
      grid-template-columns: 44px minmax(220px, 1fr) minmax(0, 2fr);
      gap: 8px 20px;
      padding: 20px 24px;
    }
    .fields {
      grid-column: auto;
      margin-top: 0;
    }
    .grid {
      grid-template-columns: minmax(0, 1fr) 96px;
    }
    .kind-f {
      grid-column: 1 / -1;
    }
    .ep {
      max-width: 320px;
    }
  }
</style>
