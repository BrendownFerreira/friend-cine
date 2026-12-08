<script lang="ts">
  import type { TitleKind } from '@friend-cine/shared';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import { genreOptions } from '../catalogo/genre-tree';
  import Button from '../ui/Button.svelte';
  import ChipInput from '../ui/ChipInput.svelte';
  import Icon from '../ui/Icon.svelte';
  import { formatBytes } from '../ui/format';
  import Spinner from '../ui/Spinner.svelte';
  import { languageLabel, subtitleNote } from './subtitle-choice';
  import { applyTmdb, dropTmdb, existingNotice, existingOf, hasEpisode, idsOf, labelsOf, type Catalog, type CatalogState, type ExistingTitle, type Row } from './incoming-view';
  import { detailsOf } from './suggest';

  type Props = { row: Row; catalog: CatalogState; disabled: boolean };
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
  // o TMDB sugere quando a linha é (ou vira) "Título novo" com "Usar dados do TMDB" marcado e o catálogo carregado:
  // sem catálogo, id sugerido ficaria sem etiqueta e seria gravado às cegas
  const cat = $derived(typeof catalog === 'object' ? catalog : null);
  let suggesting = $state(false);
  async function suggest(c: Catalog) {
    const tmdb = row.tmdb;
    if (!tmdb) return;
    const asked = row.kind;
    suggesting = true;
    const d = await detailsOf(tmdb);
    suggesting = false;
    // a linha pode ter mudado durante a espera: lê de novo e só aplica sobre o que ela é agora
    if (!row.useTmdb || row.mode !== 'new' || row.tmdb?.tmdbId !== tmdb.tmdbId || row.tmdbSuggested) return;
    if (!d) row.tmdbFailed = true;
    else Object.assign(row, applyTmdb($state.snapshot(row), d, c, asked));
  }
  $effect(() => {
    if (cat && row.mode === 'new' && row.useTmdb && row.tmdb && !row.tmdbSuggested && !row.tmdbFailed) untrack(() => void suggest(cat));
  });
  function setTmdb(on: boolean) {
    row.useTmdb = on;
    if (!on) Object.assign(row, dropTmdb($state.snapshot(row))); // o que a sugestão trouxe sai; o que o dono pôs fica
  }

  const catOptions = $derived(cat ? cat.categories.map((c) => ({ label: c.name })) : []);
  const genOptions = $derived(cat ? genreOptions(cat.genres, row.categories).map((g) => ({ label: cat.genLabels.get(g.id)! })) : []);
  const named = (ids: number[], names: Map<number, string> | undefined) => (names ? ids.flatMap((id) => (names.has(id) ? [{ id, label: names.get(id)! }] : [])) : []);
  const readOnly = $derived({ cats: named(row.titleCategories, cat?.catLabels), gens: named(row.titleGenres, cat?.genLabels) });
  const notice = $derived(existingNotice(row));

  // legendas do torrent: recolhidas em tela estreita quando são mais de três
  let subsOpen = $state(untrack(() => (row.torrent?.subtitles.length ?? 0) <= 3 || !globalThis.matchMedia?.('(max-width: 600px)').matches));
  function setSubtitle(fileId: number, on: boolean) {
    const all = row.torrent?.subtitles ?? [];
    row.subtitleIds = all.map((s) => s.fileId).filter((id) => (id === fileId ? on : row.subtitleIds.includes(id)));
  }
  const chosenName = $derived(row.titleId === null ? '' : (results.find((r) => r.id === row.titleId)?.name ?? row.title));

  // em coluna estreita, a linha que já chegou com título escolhido mostra só o resumo; o formulário segue montado (só escondido), então nada se perde
  const hasChoice = $derived(row.mode === 'existing' && row.titleId !== null);
  let foldWanted = $state(untrack(() => row.mode === 'existing' && row.titleId !== null));
  const folded = $derived(foldWanted && hasChoice && row.status !== 'error');
  const epText = $derived(`${row.season.trim() ? `Temporada ${row.season.trim()}` : 'Sem temporada'}, ${row.episode.trim() ? `episódio ${row.episode.trim()}` : 'sem episódio'}`);
  async function unfold() {
    foldWanted = false;
    await tick(); // o botão sumiu com o resumo: o foco vai à busca, que é o que o "Alterar" muda
    document.getElementById(`${uid}-q`)?.focus();
  }
</script>

<li class="row" class:selected={row.selected} class:folded data-incoming-row>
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

  {#if folded}
    <div class="sum">
      <p>Título escolhido: <strong>{chosenName}</strong>{row.titleKind ? ` (${kindLabel(row.titleKind)})` : ''}</p>
      {#if hasEpisode(row)}<p class="sum-meta">{epText}</p>{/if}
      {#if row.torrent?.subtitles.length}<p class="sum-meta">Legendas do torrent: {row.subtitleIds.length} de {row.torrent.subtitles.length} marcadas</p>{/if}
      {#if notice && !(row.status === 'error' && row.message === notice)}
        <p class="notice" role="status"><span class="notice-icon"><Icon name="alert" size={18} /></span><span><strong>Atenção:</strong> {notice}</span></p>
      {/if}
      <div><Button variant="secondary" disabled={locked} aria-label={`Alterar a classificação de ${row.filename}`} onclick={unfold}>Alterar</Button></div>
    </div>
  {/if}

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
        <div class="tmdb">
          <label>
            <input type="checkbox" checked={row.useTmdb} onchange={(e) => setTmdb(e.currentTarget.checked)} />
            <span>Usar dados do TMDB: {row.tmdb.name}{row.tmdb.year ? ` (${row.tmdb.year})` : ''}</span>
          </label>
          {#if suggesting}<Spinner size={16} label="Buscando sugestões do TMDB" />{/if}
        </div>
        {#if row.tmdbFailed}
          <p class="msg bad" role="alert">Não foi possível buscar as sugestões do TMDB. Desmarque e marque de novo para tentar outra vez.</p>
        {/if}
      {/if}
      {#if cat}
        <div class="field">
          <ChipInput id="{uid}-cat" label="Categorias" bind:values={() => labelsOf(row.categories, cat.catLabels), (v) => (row.categories = idsOf(v, cat.catLabels, row.categories))} suggestions={catOptions} allowCreate={false} describedby="{uid}-cg-h" />
        </div>
        <div class="field">
          <ChipInput id="{uid}-gen" label="Gêneros" bind:values={() => labelsOf(row.genres, cat.genLabels), (v) => (row.genres = idsOf(v, cat.genLabels, row.genres))} suggestions={genOptions} allowCreate={false} describedby="{uid}-cg-h" />
          <p id="{uid}-cg-h" class="hint">{row.tmdbSuggested ? 'Sugeridos pelo TMDB. Tire o que não serve antes de classificar.' : 'Opcionais. Dá para ajustar depois, em Editar.'}</p>
        </div>
      {:else if catalog === 'carregando'}
        <p class="msg">Carregando categorias e gêneros…</p>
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
            {#if cat}
              <div>
                <dt>Categorias</dt>
                <dd>{#each readOnly.cats as c (c.id)}<span class="tag">{c.label}</span>{:else}<span class="none">Nenhuma</span>{/each}</dd>
              </div>
              <div>
                <dt>Gêneros</dt>
                <dd>{#each readOnly.gens as g (g.id)}<span class="tag">{g.label}</span>{:else}<span class="none">Nenhum</span>{/each}</dd>
              </div>
            {:else if catalog === 'carregando'}
              <div><dt>Categorias e gêneros</dt><dd><span class="none">Carregando…</span></dd></div>
            {/if}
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
    {#if row.torrent && row.torrent.subtitles.length}
      {@const subs = row.torrent.subtitles}
      <details class="subs" bind:open={subsOpen}>
        <summary>Legendas do torrent: {row.subtitleIds.length} de {subs.length} marcadas</summary>
        <ul>
          {#each subs as s (s.fileId)}
            {@const note = subtitleNote(s)}
            <li>
              <label>
                <input type="checkbox" checked={row.subtitleIds.includes(s.fileId)} onchange={(e) => setSubtitle(s.fileId, e.currentTarget.checked)} />
                <span class="sn">
                  <span class="sname">{s.name}</span>
                  <span class="smeta">{languageLabel(s.language)}, {formatBytes(s.size)}{#if note}. {note}{/if}</span>
                </span>
              </label>
            </li>
          {/each}
        </ul>
      </details>
    {/if}
    <!-- status, não alert: é um estado da linha desde o carregamento (várias linhas não devem interromper a leitura de uma vez); o erro do confirmar, com o mesmo texto, sai como alert acima -->
    {#if notice && !(row.status === 'error' && row.message === notice)}
      <p class="notice" role="status"><span class="notice-icon"><Icon name="alert" size={18} /></span><span><strong>Atenção:</strong> {notice}</span></p>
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
    border-radius: var(--radius-lg);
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
  /* a caixa desenhada fica em 20 px; o alvo de toque é o rótulo em volta (44 px ou a linha inteira) */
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
    font-size: var(--text-ui);
    font-variant-numeric: tabular-nums;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    color: var(--muted);
    font-size: var(--text-ui);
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
  .tmdb label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    cursor: pointer;
  }
  .tmdb {
    display: flex;
    align-items: center;
    gap: 10px;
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
    font-size: var(--text-ui);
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
    border-radius: var(--radius-pill);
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
    font-size: var(--text-ui);
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  /* o texto carrega o aviso; o ícone e o tom só reforçam */
  .notice {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 14px;
    border: 1px solid color-mix(in srgb, var(--warn) 40%, transparent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--warn) 9%, var(--surface));
    font-size: var(--text-ui);
  }
  .notice-icon {
    flex: none;
    display: flex;
    margin-top: 1px;
    color: var(--warn);
  }
  .sum {
    display: grid;
    grid-column: 1 / -1;
    gap: 8px;
    margin-top: 12px;
  }
  .sum > p:first-child {
    color: var(--ok);
  }
  .sum-meta {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .folded .fields {
    display: none;
  }
  .subs summary {
    display: flex;
    align-items: center;
    min-height: var(--tap);
    font-size: var(--text-ui);
    font-weight: 600;
    cursor: pointer;
  }
  .subs ul {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .subs label {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-height: var(--tap);
    padding: 8px 0;
    cursor: pointer;
  }
  .subs input {
    flex: none;
    margin-top: 1px;
  }
  .sn {
    display: grid;
    min-width: 0;
  }
  .sname {
    overflow-wrap: anywhere;
  }
  .smeta {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .fields :global(.chips > label) {
    font-size: var(--text-ui);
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
    font-size: var(--text-ui);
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
    border-radius: var(--radius-pill);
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
    font-size: var(--text-ui);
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
    /* coluna larga: o formulário cabe ao lado do arquivo, então sempre aberto */
    .sum {
      display: none;
    }
    .folded .fields {
      display: grid;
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
