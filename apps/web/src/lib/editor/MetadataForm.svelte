<script lang="ts">
  import { GENRE_MAX, type Title, type TitleKind } from '@friend-cine/shared';
  import { onMount, tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import { sameChip } from '../ui/chips';
  import Button from '../ui/Button.svelte';
  import ChipInput from '../ui/ChipInput.svelte';
  import TmdbSearch, { type TmdbDetails } from './TmdbSearch.svelte';

  type Props = { title: Title; dirty?: boolean; onsaved: (t: Title) => void };
  let { title, dirty = $bindable(false), onsaved }: Props = $props();

  const kinds: { value: TitleKind; label: string }[] = [
    { value: 'movie', label: 'Filme' },
    { value: 'series', label: 'Série' },
    { value: 'other', label: 'Outros' },
  ];
  type CollectionRef = { id: number; name: string } | { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null };
  type Fields = { name: string; originalName: string; year: string; kind: TitleKind; overview: string; genres: string[]; tags: string[]; collections: CollectionRef[] };
  // dados que só o TMDB preenche; posterPath e backdropPath só vão no pedido quando a pessoa escolheu um resultado
  type Extra = { tmdbId: number | null; tmdbKind: Title['tmdbKind']; runtime: number | null; posterPath?: string | null; backdropPath?: string | null };

  const from = (t: Title): { f: Fields; extra: Extra } => ({
    f: { name: t.name, originalName: t.originalName ?? '', year: t.year?.toString() ?? '', kind: t.kind, overview: t.overview ?? '', genres: t.genres.map((g) => g.name), tags: t.tags.map((x) => x.name), collections: t.collections.map(({ id, name }) => ({ id, name })) },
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

  let status = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let error = $state('');
  let nameError = $state('');
  let yearError = $state('');
  let filled = $state(false);
  let nameInput: HTMLInputElement | undefined = $state();
  let root: HTMLElement | undefined = $state();

  // sugestões: falha calada, o campo segue aceitando o que já existe nos dados do título
  type Item = { id: number; name: string; count: number };
  let genreAll = $state<Item[]>([]);
  let tagAll = $state<Item[]>([]);
  // as sugestões seguem só com o que está em uso, como antes de gêneros e tags terem lista própria
  const genreOpts = $derived(genreAll.filter((i) => i.count > 0));
  const tagOpts = $derived(tagAll.filter((i) => i.count > 0));
  // nome já conhecido vai pelo id (a API acha pelo nome só em pt-BR, e a tag do TMDB tem o nome en)
  const knownId = (known: { id: number; name: string }[], name: string) => known.find((x) => x.name === name)?.id ?? null;
  let collectionOpts = $state<{ id: number; name: string; count: number }[]>([]);
  let keywords = $state<TmdbDetails['keywords']>([]);
  let tmdbCollection = $state<TmdbDetails['collection']>(null);
  let tagInput: HTMLInputElement | undefined = $state();
  // clicar na palavra-chave arma o id; a próxima tag adicionada leva o id e desarma (nome da tag -> id no TMDB, até salvar)
  let armed: number | null = null;
  const tagIds: { name: string; id: number }[] = [];
  function onTagAdd(name: string) {
    if (armed !== null) tagIds.push({ name, id: armed });
    armed = null;
  }
  // campo vazio ou foco fora desarma; o texto pendente no blur já entrou pelo onadd antes deste ouvinte
  $effect(() => {
    const el = tagInput;
    if (!el) return;
    const disarm = () => {
      if (!el.value.trim()) armed = null;
    };
    const blur = () => (armed = null);
    el.addEventListener('input', disarm);
    el.addEventListener('blur', blur);
    return () => {
      el.removeEventListener('input', disarm);
      el.removeEventListener('blur', blur);
    };
  });
  let detailsSeq = 0; // o pedido de segundo plano não vale depois de um fill

  onMount(() => {
    void apiCall('listGenres', { query: {} }).then((r) => (genreAll = r.items), () => {});
    void apiCall('listTags', { query: {} }).then((r) => (tagAll = r.items), () => {});
    void apiCall('listCollections', { query: { page: 1, pageSize: 200 } }).then((r) => (collectionOpts = r.items), () => {});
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

  // o TMDB nomeia "X: Coleção"; a API grava só "X"
  const plain = (n: string) => n.replace(/:?\s*Coleção$/i, '').trim().toLocaleLowerCase('pt-BR');
  const sameCollection = (a: string, b: string) => plain(a) === plain(b);
  const toSuggestions = (list: Item[]) => list.map((i) => ({ label: i.name, hint: String(i.count) }));
  const collectionSuggestions = $derived([
    ...collectionOpts.map((c) => ({ label: c.name, hint: String(c.count) })),
    ...(tmdbCollection && !collectionOpts.some((c) => sameCollection(c.name, tmdbCollection!.name)) ? [{ label: tmdbCollection.name, hint: 'TMDB' }] : []),
  ]);
  const setCollections = (names: string[]) => {
    f.collections = names.flatMap((n) => {
      const kept = f.collections.find((c) => c.name === n);
      if (kept) return [kept];
      const known = collectionOpts.find((c) => c.name === n);
      if (known) return [{ id: known.id, name: known.name }];
      const t = tmdbCollection;
      return t && t.name === n ? [{ tmdbId: t.tmdbId, name: t.name, posterPath: t.posterPath, backdropPath: t.backdropPath }] : [];
    });
  };
  const kwText = (k: TmdbDetails['keywords'][number]) => k.tagName ?? k.name;
  const pendingKeywords = $derived(
    keywords.filter((k, i) => !f.tags.some((t) => sameChip(t, kwText(k))) && keywords.findIndex((o) => sameChip(kwText(o), kwText(k))) === i),
  );

  function pickKeyword(k: TmdbDetails['keywords'][number]) {
    if (!tagInput) return;
    // o campo é do ChipInput: escreve o texto e avisa por 'input' para o estado dele acompanhar
    tagInput.value = k.tagName ?? k.name;
    tagInput.dispatchEvent(new Event('input', { bubbles: true }));
    tagInput.focus();
    tagInput.select();
    armed = k.tmdbId; // depois do foco: o blur do campo desarma
  }

  function addAllKeywords() {
    const list = pendingKeywords.filter((k) => kwText(k).length <= GENRE_MAX);
    // palavra-chave já escrita no campo por um clique entra pela lista; o texto sai para não virar tag repetida
    if (tagInput && list.some((k) => sameChip(kwText(k), tagInput!.value))) {
      tagInput.value = '';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    for (const k of list) tagIds.push({ name: kwText(k), id: k.tmdbId });
    f.tags = [...f.tags, ...list.map(kwText)];
    armed = null;
    tagInput?.focus(); // o botão some junto com a lista
  }

  async function fill(d: TmdbDetails) {
    f.name = d.name;
    f.originalName = d.originalName ?? '';
    f.year = d.year?.toString() ?? '';
    f.overview = d.overview ?? '';
    f.genres = d.genres.map((g) => g.name);
    detailsSeq++;
    tagIds.length = 0; // os ids do filme anterior não valem mais
    armed = null;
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
    const changed = <K extends 'genres' | 'tags' | 'collections'>(k: K) => JSON.stringify(f[k]) !== JSON.stringify(base[k]);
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
          ...(changed('genres') && { genres: f.genres.map((name) => knownId([...title.genres, ...genreAll], name) ?? { name }) }),
          ...(changed('tags') && {
            tags: f.tags.map((name) => {
              const hit = tagIds.findLast((p) => sameChip(p.name, name));
              if (hit) return { name, tmdbKeywordId: hit.id };
              const id = knownId([...title.tags, ...tagAll], name);
              return id === null ? { name } : { id };
            }),
          }),
          ...(changed('collections') && { collections: f.collections.map((c) => ('id' in c ? { id: c.id } : c)) }),
          tmdbId: extra.tmdbId,
          tmdbKind: extra.tmdbKind,
          runtime: extra.runtime,
          ...(extra.posterPath !== undefined && { posterPath: extra.posterPath }),
          ...(extra.backdropPath !== undefined && { backdropPath: extra.backdropPath }),
        },
      });
      saved = snapshot;
      // a resposta traz os nomes e ids reais das coleções; só troca se nada mudou durante o pedido
      if (now() === snapshot) {
        f.collections = updated.collections.map(({ id, name }) => ({ id, name }));
        saved = now();
      }
      void apiCall('listCollections', { query: { page: 1, pageSize: 200 } }).then((r) => (collectionOpts = r.items), () => {});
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
        <span class="lbl" id="m-kind">Tipo</span>
        <div class="kinds" role="group" aria-labelledby="m-kind">
          {#each kinds as k (k.value)}
            <button type="button" aria-pressed={f.kind === k.value} onclick={() => (f.kind = k.value)}>{k.label}</button>
          {/each}
        </div>
      </div>
    </div>

    <div class="field">
      <label for="m-ov">Sinopse</label>
      <textarea id="m-ov" bind:value={f.overview} rows="5"></textarea>
    </div>
    <div class="field">
      <ChipInput id="m-gen" label="Gêneros" bind:values={f.genres} suggestions={toSuggestions(genreOpts)} max={GENRE_MAX} describedby="m-gen-h" />
      <p id="m-gen-h" class="hint">Digite e tecle Enter para adicionar, como Drama ou Suspense.</p>
    </div>
    <div class="field">
      <ChipInput id="m-tags" label="Tags" bind:values={f.tags} suggestions={toSuggestions(tagOpts)} max={GENRE_MAX} bind:inputEl={tagInput} onadd={onTagAdd} describedby="m-tags-h" />
      <p id="m-tags-h" class="hint">Palavras soltas para achar o título depois, como Distopia ou Viagem no tempo.</p>
      {#if pendingKeywords.length}
        <div class="kw" role="group" aria-label="Palavras-chave do TMDB">
          <span class="kw-l">Do TMDB</span>
          {#each pendingKeywords as k (k.tmdbId)}
            <!-- mousedown sem tirar o foco do campo: trocar de palavra-chave não confirma a anterior -->
            <button type="button" onmousedown={(e) => e.preventDefault()} onclick={() => pickKeyword(k)}>{k.tagName ?? k.name}</button>
          {/each}
          {#if pendingKeywords.length > 1}
            <button type="button" class="kw-all" data-kw-all onmousedown={(e) => e.preventDefault()} onclick={addAllKeywords}>Adicionar todas</button>
          {/if}
        </div>
      {/if}
    </div>
    <div class="field">
      <ChipInput id="m-col" label="Coleções" bind:values={() => f.collections.map((c) => c.name), setCollections} suggestions={collectionSuggestions} allowCreate={false} describedby="m-col-h" />
      <p id="m-col-h" class="hint">Escolha uma coleção da lista. Para criar uma nova, use a página Coleções.</p>
    </div>

    <div class="bar">
      <Button type="submit" variant="primary" data-save loading={status === 'saving'}>Salvar</Button>
      {#if dirty}<Button type="button" variant="ghost" onclick={reset}>Desfazer</Button>{/if}
      <p class="state" class:warn={dirty} class:bad={status === 'error' && !!error} role={status === 'error' ? 'alert' : 'status'}>
        {#if status === 'error'}{error}{:else if dirty}Alterações não salvas{:else if status === 'saved'}Salvo{:else}Sem alterações{/if}
      </p>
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
    border-radius: 99px;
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
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .kw {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .kw-l {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .kw button {
    min-height: 32px;
    padding: 0 11px;
    border: 1px dashed var(--line);
    border-radius: 99px;
    background: transparent;
    color: var(--muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .kw button:hover {
    color: var(--text);
    border-color: var(--muted);
  }
  .kw .kw-all {
    border-style: solid;
    color: var(--text);
  }
  .err {
    color: var(--bad);
    font-size: 0.9375rem;
  }
  .note {
    padding: 10px 14px;
    border: 1px solid color-mix(in srgb, var(--info) 45%, var(--line));
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--info) 10%, var(--surface));
    font-size: 0.9375rem;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }
  .state {
    color: var(--muted);
    font-size: 0.9375rem;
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
