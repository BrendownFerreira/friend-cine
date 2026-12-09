<script lang="ts">
  import { CollectionRole, GENRE_MAX, TITLE_NAME_MAX, type AgeRating, type Category, type Collection, type Genre, type Tag, type Title, type TitleKind } from '@friend-cine/shared';
  import { onMount, tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import { genreLabel, genreOptions } from '../catalogo/genre-tree';
  import { ratingLabel } from '../ui/badges';
  import { sameChip } from '../ui/chips';
  import RatingBadge from '../ui/RatingBadge.svelte';
  import Button from '../ui/Button.svelte';
  import ChipInput from '../ui/ChipInput.svelte';
  import { applySuggestion, keywordField, listsBody, listsFrom, pendingKeywords, reconcile, ROLE_LABELS, tagChoices, type CollectionField, type GenreField, type Lists, type TagField } from './classification';
  import TmdbSearch, { type TmdbDetails } from './TmdbSearch.svelte';

  type Props = { title: Title; dirty?: boolean; onsaved: (t: Title) => void };
  let { title, dirty = $bindable(false), onsaved }: Props = $props();

  const kinds: { value: TitleKind; label: string }[] = [
    { value: 'movie', label: 'Filme' },
    { value: 'series', label: 'Série' },
    { value: 'other', label: 'Outro' },
  ];
  // em ordem de idade: o `options` do enum põe as chaves numéricas antes do 'L'
  const AGES: AgeRating[] = ['L', '10', '12', '14', '16', '18'];
  // ageRating: 'auto' segue a regra do TMDB; uma faixa é a escolha à mão
  type Fields = { name: string; originalName: string; year: string; kind: TitleKind; overview: string; ageRating: AgeRating | 'auto' } & Lists;
  // dados que só o TMDB preenche; posterPath e backdropPath só vão no pedido quando a pessoa escolheu um resultado
  type Extra = { tmdbId: number | null; tmdbKind: Title['tmdbKind']; runtime: number | null; posterPath?: string | null; backdropPath?: string | null };

  const from = (t: Title): { f: Fields; extra: Extra } => ({
    f: {
      name: t.name, originalName: t.originalName ?? '', year: t.year?.toString() ?? '', kind: t.kind, overview: t.overview ?? '',
      ageRating: t.ageRatingSource === 'manual' && t.ageRating ? t.ageRating : 'auto', ...listsFrom(t),
    },
    extra: { tmdbId: t.tmdbId, tmdbKind: t.tmdbKind, runtime: t.runtime },
  });
  const initial = untrack(() => from(title));
  let f = $state<Fields>(initial.f);
  let extra = $state<Extra>(initial.extra);
  // retrato do que está salvo: fixado na saída do pedido, não quando a resposta chega
  let saved = $state.raw(JSON.stringify(initial));
  const now = () => JSON.stringify({ f, extra });
  $effect(() => {
    dirty = now() !== saved;
  });

  // a automática só é conhecida enquanto vale: com a escolha à mão gravada, o contrato traz só a manual
  const autoLabel = $derived(
    title.ageRating && (title.ageRatingSource === 'br' || title.ageRatingSource === 'us')
      ? `Automática (${title.ageRating === 'L' ? 'Livre' : title.ageRating}, ${title.ageRatingSource === 'br' ? 'do Brasil' : 'dos EUA'})`
      : 'Automática',
  );

  let status = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let error = $state('');
  let nameError = $state('');
  let yearError = $state('');
  let filled = $state(false);
  let nameInput: HTMLInputElement | undefined = $state();
  let root: HTMLElement | undefined = $state();

  // listas de apoio: falha calada, o campo segue aceitando o que já existe nos dados do título
  let categoryAll = $state<Category[]>([]);
  let genreAll = $state<Genre[]>([]);
  let tagAll = $state<Tag[]>([]);
  let collectionAll = $state<Collection[]>([]);
  let keywords = $state<TmdbDetails['keywords']>([]);
  let tmdbCollection = $state<TmdbDetails['collection']>(null);
  let tagInput: HTMLInputElement | undefined = $state();
  let detailsSeq = 0; // o pedido de segundo plano não vale depois de um fill

  const loadLists = () => {
    void apiCall('listCategories', {}).then((r) => (categoryAll = r.items), () => {});
    void apiCall('listGenres', { query: {} }).then((r) => (genreAll = r.items), () => {});
    void apiCall('listTags', { query: {} }).then((r) => (tagAll = r.items), () => {});
    void apiCall('listCollections', { query: { page: 1, pageSize: 200 } }).then((r) => (collectionAll = r.items), () => {});
  };

  onMount(() => {
    loadLists();
    if (title.tmdbId && title.tmdbKind) {
      const mine = detailsSeq;
      void apiCall('tmdbDetails', { params: { kind: title.tmdbKind, id: title.tmdbId } }).then(
        (d) => {
          if (mine !== detailsSeq) return;
          keywords = d.keywords;
          tmdbCollection = d.collection;
        },
        () => {},
      );
    }
  });

  // o campo de etiquetas trabalha com rótulos; o formulário guarda ids e formas de criação (classification.ts)
  const catName = $derived(new Map([...title.categories, ...categoryAll].map((c) => [c.id, c.name])));
  const genName = $derived(new Map<number, string>([...title.genres.map((g) => [g.id, g.name] as const), ...genreAll.map((g) => [g.id, genreLabel(g, genreAll)] as const)]));
  const genText = (g: GenreField) => (typeof g === 'number' ? (genName.get(g) ?? `Gênero ${g}`) : g.name);
  const idByName = (names: Map<number, string>, label: string) => [...names].find(([, n]) => n === label)?.[0];

  const categoryValues = {
    get: () => f.categories.map((id) => catName.get(id) ?? `Categoria ${id}`),
    set: (v: string[]) => (f.categories = v.flatMap((l) => idByName(catName, l) ?? [])),
  };
  const genreValues = {
    get: () => f.genres.map(genText),
    set: (v: string[]) => (f.genres = reconcile<GenreField>(v, f.genres, genText, (l) => idByName(genName, l) ?? { name: l })),
  };
  const genreSuggestions = $derived(genreOptions(genreAll, f.categories).map((g) => ({ label: genName.get(g.id)! })));

  const kwText = (k: TmdbDetails['keywords'][number]) => k.tagName ?? k.name;
  const tagValues = {
    get: () => f.tags.map((t) => t.name),
    set: (v: string[]) =>
      (f.tags = reconcile<TagField>(v, f.tags, (t) => t.name, (l) => {
        const known = tagAll.find((t) => t.name === l);
        if (known) return { id: known.id, name: known.name };
        const kw = keywords.find((k) => sameChip(kwText(k), l));
        return kw ? keywordField(kw) : { name: l };
      })),
  };
  const tagSuggestions = $derived(tagChoices(tagAll, keywords).map((t) => ({ label: t.name, hint: t.count ? String(t.count) : undefined })));
  // palavra-chave com mais de GENRE_MAX caracteres não cabe numa tag
  const pending = $derived(pendingKeywords(keywords, f.tags).filter((k) => kwText(k).length <= GENRE_MAX));

  async function addKeywords(list: typeof pending) {
    f.tags = [...f.tags, ...list.map(keywordField)];
    await tick();
    // o botão clicado some: o foco vai para a próxima palavra-chave (a lista de sugestões do campo abriria por cima delas) ou, sem mais nenhuma, para o campo
    const active = document.activeElement;
    if (root?.contains(active) || active === document.body) (root?.querySelector<HTMLElement>('.kw button') ?? tagInput)?.focus({ preventScroll: true });
  }

  // o TMDB nomeia "X: Coleção"; a API grava só "X"
  const plain = (n: string) => n.replace(/:?\s*Coleção$/i, '').trim().toLocaleLowerCase('pt-BR');
  const sameCollection = (a: string, b: string) => plain(a) === plain(b);
  const collectionSuggestions = $derived([
    ...collectionAll.map((c) => ({ label: c.name, hint: String(c.count) })),
    ...(tmdbCollection && !collectionAll.some((c) => sameCollection(c.name, tmdbCollection!.name)) ? [{ label: tmdbCollection.name, hint: 'TMDB' }] : []),
  ]);
  const collectionValues = {
    get: () => f.collections.map((c) => c.name),
    set: (v: string[]) =>
      (f.collections = reconcile<CollectionField>(v, f.collections, (c) => c.name, (l) => {
        const known = collectionAll.find((c) => c.name === l);
        if (known) return { id: known.id, name: known.name, role: 'main' };
        const t = tmdbCollection;
        if (t && t.name === l) return { tmdbId: t.tmdbId, name: t.name, posterPath: t.posterPath, backdropPath: t.backdropPath };
        return { name: l, kind: 'franchise' }; // só nasce ao salvar
      })),
  };

  async function fill(d: TmdbDetails) {
    f.name = d.name;
    f.originalName = d.originalName ?? '';
    f.year = d.year?.toString() ?? '';
    f.overview = d.overview ?? '';
    // categorias e gêneros vêm da tradução do servidor (suggested), não dos nomes crus do TMDB
    const s = applySuggestion(f, d);
    f.categories = s.categories;
    f.genres = s.genres;
    detailsSeq++;
    keywords = d.keywords;
    tmdbCollection = d.collection;
    const c = d.collection;
    if (c && !f.collections.some((x) => sameCollection(x.name, c.name))) f.collections.push({ tmdbId: c.tmdbId, name: c.name, posterPath: c.posterPath, backdropPath: c.backdropPath });
    extra = { tmdbId: d.tmdbId, tmdbKind: d.tmdbKind, runtime: d.runtime, posterPath: d.posterPath, backdropPath: d.backdropPath };
    filled = true;
    status = 'idle';
    await tick();
    // o foco só vai para o nome se continua na busca ou se se perdeu para o body
    const active = document.activeElement;
    if (root?.contains(active) || active === document.body) nameInput?.focus({ preventScroll: true });
  }

  function reset() {
    // o Desfazer some junto com a barra presa: o foco passa antes ao Salvar, que fica (sem isso a navegação espacial o leva ao vizinho mais próximo da tela)
    if (root?.contains(document.activeElement)) root.querySelector<HTMLElement>('[data-save]')?.focus({ preventScroll: true });
    const s = JSON.parse(saved) as { f: Fields; extra: Extra };
    f = s.f;
    extra = s.extra;
    filled = false;
    nameError = yearError = error = '';
    status = 'idle';
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (status === 'saving' || (!dirty && status !== 'error')) return;
    nameError = f.name.trim() ? '' : 'Dê um nome ao título.';
    yearError = /^(\d{4})?$/.test(f.year.trim()) ? '' : 'Use quatro dígitos, como 2019.';
    if (nameError || yearError) return;
    const snapshot = now();
    // lista só vai no pedido se mudou: editor aberto há tempo não regrava (nem recusa) o que outra pessoa mudou
    const base = (JSON.parse(saved) as { f: Fields }).f;
    status = 'saving';
    error = '';
    try {
      const updated = await apiCall('updateTitle', {
        params: { id: title.id },
        body: {
          kind: f.kind,
          name: f.name.trim(),
          originalName: f.originalName.trim() || null,
          year: f.year.trim() ? Number(f.year) : null,
          overview: f.overview.trim() || null,
          ...listsBody(f, base),
          // só vai se o dono mexeu: null devolve à regra automática
          ...(f.ageRating !== base.ageRating && { ageRating: f.ageRating === 'auto' ? null : f.ageRating }),
          tmdbId: extra.tmdbId,
          tmdbKind: extra.tmdbKind,
          runtime: extra.runtime,
          ...(extra.posterPath !== undefined && { posterPath: extra.posterPath }),
          ...(extra.backdropPath !== undefined && { backdropPath: extra.backdropPath }),
        },
      });
      saved = snapshot;
      // a resposta traz os ids reais do que nasceu ao salvar (gênero, tag, coleção); só troca se nada mudou durante o pedido
      if (now() === snapshot) {
        Object.assign(f, listsFrom(updated));
        saved = now();
      }
      loadLists();
      filled = false;
      status = 'saved';
      onsaved(updated);
    } catch (err) {
      error = err instanceof ApiClientError ? err.message : 'Não foi possível salvar.';
      status = 'error';
    }
    await tick();
    // o botão ficou desabilitado durante o pedido e o foco foi para o body: devolve só nesse caso
    if (document.activeElement === document.body) root?.querySelector<HTMLElement>('[data-save]')?.focus({ preventScroll: true });
  }
</script>

{#snippet collectionRole(label: string, i: number)}
  {@const c = f.collections[i]}
  {#if c && 'id' in c}
    <select class="role" aria-label="Papel de {label} neste título" value={c.role} onchange={(e) => (c.role = CollectionRole.parse(e.currentTarget.value))}>
      {#each CollectionRole.options as r (r)}<option value={r}>{ROLE_LABELS[r]}</option>{/each}
    </select>
  {:else}
    <span class="new" title="Criada ao salvar">nova</span>
  {/if}
{/snippet}

<div class="meta" bind:this={root}>
  <TmdbSearch initialQuery={title.name} kind={f.kind} onpick={fill} />

  <form onsubmit={save} novalidate>
    {#if filled}<p class="note" role="status">Campos preenchidos com os dados do TMDB. Confira e salve.</p>{/if}

    <div class="field">
      <label for="m-name">Nome</label>
      <input id="m-name" bind:this={nameInput} bind:value={f.name} maxlength="200" autocomplete="off" aria-invalid={nameError ? 'true' : undefined} aria-describedby={nameError ? 'm-name-e' : undefined} />
      {#if nameError}<p id="m-name-e" class="err" role="alert">{nameError}</p>{/if}
    </div>
    <div class="field">
      <label for="m-orig">Nome original</label>
      <input id="m-orig" bind:value={f.originalName} maxlength="200" autocomplete="off" />
    </div>

    <div class="two">
      <div class="field">
        <label for="m-year">Ano</label>
        <input id="m-year" bind:value={f.year} inputmode="numeric" maxlength="4" autocomplete="off" aria-invalid={yearError ? 'true' : undefined} aria-describedby={yearError ? 'm-year-e' : undefined} />
        {#if yearError}<p id="m-year-e" class="err" role="alert">{yearError}</p>{/if}
      </div>
      <div class="field">
        <span class="lbl" id="m-kind">Formato</span>
        <div class="kinds" role="group" aria-labelledby="m-kind">
          {#each kinds as k (k.value)}
            <button type="button" aria-pressed={f.kind === k.value} onclick={() => (f.kind = k.value)}>{k.label}</button>
          {/each}
        </div>
      </div>
    </div>

    <div class="field">
      <span class="lbl" id="m-age">Classificação indicativa</span>
      <div class="kinds ages" role="group" aria-labelledby="m-age" aria-describedby="m-age-h">
        <button type="button" aria-pressed={f.ageRating === 'auto'} onclick={() => (f.ageRating = 'auto')}>{autoLabel}</button>
        {#each AGES as r (r)}
          <button type="button" class="age" aria-pressed={f.ageRating === r} aria-label={ratingLabel(r, 'manual')} onclick={() => (f.ageRating = r)}>
            <RatingBadge rating={r} source="manual" size="sm" decorative />
          </button>
        {/each}
      </div>
      <p id="m-age-h" class="hint">A automática vem do TMDB: a do Brasil ou, sem ela, a dos EUA convertida. A escolhida aqui fica, mesmo quando os dados do TMDB são atualizados.</p>
    </div>
    <div class="field">
      <label for="m-ov">Sinopse</label>
      <textarea id="m-ov" bind:value={f.overview} rows="5"></textarea>
    </div>
    <div class="field">
      <ChipInput id="m-cat" label="Categorias" bind:values={categoryValues.get, categoryValues.set} suggestions={categoryAll.map((c) => ({ label: c.name }))} allowCreate={false} describedby="m-cat-h" />
      <p id="m-cat-h" class="hint">Anime, Documentário e outras. Elas definem quais gêneros aparecem como sugestão.</p>
    </div>
    <div class="field">
      <ChipInput id="m-gen" label="Gêneros" bind:values={genreValues.get, genreValues.set} suggestions={genreSuggestions} max={GENRE_MAX} describedby="m-gen-h" />
      <p id="m-gen-h" class="hint">Escolha da lista, como Fantasia › Isekai. Um gênero que não existe é criado ao salvar.</p>
    </div>
    <div class="field">
      <ChipInput id="m-tags" label="Tags" bind:values={tagValues.get, tagValues.set} suggestions={tagSuggestions} max={GENRE_MAX} bind:inputEl={tagInput} describedby="m-tags-h" />
      <p id="m-tags-h" class="hint">Palavras soltas para achar o título depois, como Distopia ou Viagem no tempo.</p>
      {#if pending.length}
        <div class="kw" role="group" aria-label="Palavras-chave do TMDB">
          <span class="kw-l">Do TMDB</span>
          {#each pending as k (k.tmdbId)}
            <button type="button" onclick={() => addKeywords([k])}>{kwText(k)}</button>
          {/each}
          {#if pending.length > 1}
            <button type="button" class="kw-all" data-kw-all onclick={() => addKeywords(pending)}>Adicionar todas</button>
          {/if}
        </div>
      {/if}
    </div>
    <div class="field">
      <ChipInput id="m-col" label="Coleções" bind:values={collectionValues.get, collectionValues.set} suggestions={collectionSuggestions} max={TITLE_NAME_MAX} describedby="m-col-h" extra={collectionRole} />
      <p id="m-col-h" class="hint">Escolha da lista ou digite um nome: a coleção nova é criada ao salvar, como Franquia. O papel diz o que este título é nela.</p>
    </div>

    <!-- com alteração não salva a barra fica presa ao rodapé da tela; o encaixe guarda o lugar dela no formulário -->
    <div class="slot">
      <div class="bar" class:float={dirty || status === 'saving'}>
        {#if dirty}<Button type="button" variant="ghost" onclick={reset}>Desfazer</Button>{/if}
        <Button type="submit" variant="primary" data-save loading={status === 'saving'}>Salvar</Button>
        <p class="state" class:warn={dirty} class:bad={status === 'error' && !!error} role={status === 'error' ? 'alert' : 'status'}>
          {#if status === 'error'}{error}{:else if dirty}Alterações não salvas{:else if status === 'saved'}Salvo{:else}Sem alterações{/if}
        </p>
      </div>
    </div>
  </form>
</div>

<style>
  .meta {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
  }
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding-top: 20px;
    border-top: 1px solid var(--line);
  }
  .field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  label,
  .lbl {
    font-weight: 600;
  }
  input,
  textarea {
    width: 100%;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  textarea {
    padding: 10px 14px;
    line-height: 1.5;
    resize: vertical;
  }
  input:focus-visible,
  textarea:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 16px;
  }
  .kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .kinds button {
    min-height: var(--tap);
    padding: 0 13px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  .kinds button:hover {
    color: var(--text);
    border-color: var(--muted);
  }
  .kinds button[aria-pressed='true'] {
    background: var(--text);
    border-color: var(--text);
    color: var(--bg);
  }
  .ages {
    gap: 6px;
  }
  .kinds .age {
    display: inline-grid;
    place-items: center;
    min-width: var(--tap);
    padding: 0;
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .kw {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px 6px;
  }
  .kw-l {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  /* 32 px de desenho; a área de toque chega a --tap por cima e por baixo, sem invadir a fileira vizinha (gap de 14) */
  .kw button {
    position: relative;
    min-height: 32px;
    padding: 0 11px;
    border: 1px dashed var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .kw button::after {
    content: '';
    position: absolute;
    inset: -7px 0; /* conta a partir de dentro da borda: 30 + 14 = --tap */
  }
  .kw button:hover {
    color: var(--text);
    border-color: var(--muted);
  }
  .kw .kw-all {
    border-style: solid;
    color: var(--text);
  }
  /* papel da coleção dentro da etiqueta: sem borda, para ler como parte dela e não como outro campo */
  /* ocupa a altura toda da etiqueta (30 px por dentro da borda), não os 28 do select */
  .role {
    align-self: stretch;
    min-height: 28px;
    max-width: 9.5rem;
    padding: 0 4px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--raised);
    color: var(--muted);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: 500;
    cursor: pointer;
  }
  .role:hover {
    color: var(--text);
  }
  .role:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }
  .new {
    padding: 0 4px;
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .err {
    color: var(--bad);
    font-size: var(--text-ui);
  }
  .note {
    padding: 10px 14px;
    border: 1px solid color-mix(in srgb, var(--info) 45%, var(--line));
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--info) 10%, var(--surface));
    font-size: var(--text-ui);
  }
  .slot {
    min-height: var(--tap);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }
  .bar.float {
    position: fixed;
    inset: auto 0 0 var(--frame-side, 0px);
    z-index: var(--z-header);
    flex-wrap: nowrap;
    justify-content: flex-end;
    padding: 12px var(--gutter-end) calc(12px + var(--safe-bottom)) var(--gutter-start);
    border-top: 1px solid var(--line);
    background: var(--surface);
    box-shadow: var(--shadow-float);
  }
  /* no celular estreito o aviso quebra em duas linhas e os botões ficam na mesma fileira */
  .bar.float .state {
    order: -1;
    min-width: 0;
    margin-right: auto;
  }
  .state {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .state.warn {
    color: var(--warn);
  }
  .state.bad {
    color: var(--bad);
  }
  @media (min-width: 560px) {
    .two {
      grid-template-columns: 96px minmax(0, 1fr);
    }
  }
</style>
