<script lang="ts">
  import type { EpisodeListItem, NextEpisode, SeasonListItem, TitleDetail, TitleListItem, Version } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { canEditTitles, canOpenIncoming } from '../../../lib/admin/access';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import { DEFAULT_FILTERS, toQuery } from '../../../lib/catalogo/filters';
  import { changes } from '../../../lib/assistir/changes';
  import { markSeen, markUnseen } from '../../../lib/assistir/continue';
  import { mainAction, usableProgress } from '../../../lib/assistir/main-action';
  import { type Progress, readProgress, readVideoProgress } from '../../../lib/assistir/progress';
  import { roleNote } from '../../../lib/catalogo/roles';
  import TitleRail from '../../../lib/catalogo/TitleRail.svelte';
  import CastRail from '../../../lib/titulo/CastRail.svelte';
  import EpisodeList from '../../../lib/titulo/EpisodeList.svelte';
  import { episodeLabel, openingSeasonId, seasonWhy, versionLabel, watchState } from '../../../lib/titulo/playable-state';
  import SeasonPicker from '../../../lib/titulo/SeasonPicker.svelte';
  import TitleBadges from '../../../lib/titulo/TitleBadges.svelte';
  import TitleFacts from '../../../lib/titulo/TitleFacts.svelte';
  import TitleName from '../../../lib/titulo/TitleName.svelte';
  import Trailer from '../../../lib/titulo/Trailer.svelte';
  import WatchTogether from '../../../lib/titulo/WatchTogether.svelte';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import Icon from '../../../lib/ui/Icon.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import { formatDuration } from '../../../lib/ui/format';
  import Notice from '../../../lib/ui/Notice.svelte';
  import { showNotice } from '../../../lib/ui/notice';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  let { data } = $props();

  const kinds = { movie: 'Filme', series: 'Série', other: 'Outros' } as const;
  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado');

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let errorText = $state('');
  let title = $state<TitleDetail | null>(null);
  let versions = $state<Version[] | null>(null); // só filme: versões em detalhe
  let sources = $state<{ masterUrl: string | null }[] | null>(null); // só filme: sem master com versão pronta, o áudio ainda converte
  let seasons = $state<SeasonListItem[]>([]);
  let seasonId = $state(0);
  let progress = $state<Progress | null>(null); // lido uma vez por título aberto; só vale se o vídeo ainda está no título
  let progressCode = $state<string | null>(null); // "T1:E3" do episódio do registro (série)
  let next = $state<NextEpisode | null | undefined>(); // série vista até o fim: o episódio seguinte; null é o último; indefinido, sem resposta
  let attempt = $state(0);
  let similar = $state<TitleListItem[]>([]);
  type RailTitle = TitleListItem & { note: string | null; current: boolean };
  let colRails = $state<{ id: number; name: string; titles: RailTitle[] }[]>([]);

  // um vídeo sem episódio (filme, anime em longa) tem a página de filme; o resto é lista por temporada
  const moviePlayable = $derived(title?.playables.find((p) => p.episodeId === null) ?? null);
  const isEpisodic = $derived(!!title && !moviePlayable && seasons.length > 0);

  $effect(() => {
    const id = data.id;
    void attempt;
    untrack(() => load(id));
  });
  let seq = 0;
  // trilhos extras: sem eles a página segue completa. Um cartaz sozinho não é trilho.
  async function loadSimilar(t: TitleDetail, mine: number) {
    similar = [];
    try {
      const { items } = await apiCall('getSimilar', { params: { id: t.id } });
      if (mine === seq) similar = items.length >= 2 ? items : [];
    } catch {
      // sem o trilho
    }
  }
  // um trilho por coleção do título, com ele mesmo incluído, na ordem da coleção
  async function loadCollections(t: TitleDetail, mine: number) {
    colRails = [];
    const found = await Promise.all(t.collections.map((c) => apiCall('getCollection', { params: { id: c.id } }).catch(() => null)));
    // o trilho mostra só os títulos, cada um com o papel que tem na coleção; as coleções filhas ficam para a página da coleção
    const rails = found.flatMap((c) =>
      c ? [{ id: c.id, name: c.name, titles: c.items.flatMap((i): RailTitle[] => (i.type === 'title' ? [{ ...i.title, note: roleNote(i.role, i.title.id === t.id), current: i.title.id === t.id }] : [])) }] : [],
    );
    if (mine === seq) colRails = rails.filter((c) => c.titles.length >= 2);
  }
  /** O registro deste navegador e o que o botão principal precisa dele: o código do episódio (série no meio) ou o episódio seguinte (série vista). */
  async function resolveProgress(t: TitleDetail, movie: boolean) {
    const saved = readProgress(t.id);
    const usable = usableProgress(saved, t.playables); // vídeo que sumiu ou episódio que não está pronto: ignora, sem apagar
    // série vista até o fim: o registro vale mesmo que o episódio visto não esteja mais pronto (o que segue vem da API)
    const done = !movie && t.kind === 'series' && saved?.finished && t.playables.some((x) => x.id === saved.playableId) ? saved : null;
    const [code, following] = await Promise.all([
      // série com registro não visto: o episódio dele dá o "T1:E3" do botão; sem isso o botão cai para o primeiro episódio
      usable && !usable.finished && !movie && t.kind === 'series'
        ? apiCall('getPlayable', { params: { id: usable.playableId } }).then((r) => (r.episode ? episodeLabel(r.episode.seasonNumber, r.episode.number) : null), () => null)
        : null,
      done ? apiCall('getNextEpisode', { params: { id: done.playableId } }).then((r) => r.next, () => undefined) : undefined, // falhou: o botão cai no primeiro episódio
    ]);
    return { progress: done ?? usable, next: following, progressCode: code };
  }
  // marcar visto, não visto ou desfazer mexe no registro: relê só o que o botão principal usa, sem refazer a página
  let refreshSeq = 0;
  async function refreshProgress() {
    const t = title;
    if (!t) return;
    const mine = seq;
    const run = ++refreshSeq;
    const r = await resolveProgress(t, !!moviePlayable);
    if (mine === seq && run === refreshSeq) ({ progress, next, progressCode } = r);
  }
  $effect(() => {
    void $changes;
    untrack(() => void refreshProgress());
  });
  async function load(id: number | null) {
    const mine = ++seq;
    title = versions = sources = progress = progressCode = null;
    next = undefined;
    seasons = [];
    seasonId = 0;
    if (id === null) return void (status = 'missing');
    status = 'loading';
    try {
      const t = await apiCall('getTitle', { params: { id } });
      const movie = t.playables.find((p) => p.episodeId === null);
      const [p, s, saved] = await Promise.all([
        movie ? apiCall('getPlayable', { params: { id: movie.id } }).catch(() => null) : null, // sem o detalhe, o estado do original basta
        !movie && t.kind === 'series' ? apiCall('listSeasons', { params: { id }, query: { pageSize: 100 } }).then((r) => r.items) : [],
        resolveProgress(t, !!movie),
      ]);
      if (mine !== seq) return;
      title = t;
      ({ progress, next, progressCode } = saved);
      versions = p?.versions ?? null;
      sources = p?.sources ?? null;
      seasons = [...s].sort((a, b) => a.number - b.number);
      seasonId = openingSeasonId(seasons); // a primeira com arquivo: o sync cria todas as temporadas do TMDB, e a T1 pode estar vazia
      status = 'ready';
      void loadCollections(t, mine);
      void loadSimilar(t, mine);
    } catch (e) {
      if (mine !== seq) return;
      status = e instanceof ApiClientError && e.code === 'NOT_FOUND' ? 'missing' : 'error';
      errorText = message(e);
    }
  }

  let episodes = $state<EpisodeListItem[]>([]);
  let epStatus = $state<'loading' | 'ready' | 'error'>('loading');
  let epError = $state('');
  let epAttempt = $state(0);
  $effect(() => {
    const id = seasonId;
    void epAttempt;
    if (id) untrack(() => loadEpisodes(id));
  });
  let epSeq = 0;
  async function loadEpisodes(id: number) {
    const mine = ++epSeq;
    epStatus = 'loading';
    episodes = [];
    try {
      const r = await apiCall('listEpisodes', { params: { id }, query: { pageSize: 200 } });
      if (mine !== epSeq) return;
      episodes = r.items.toSorted((a, b) => a.number - b.number);
      epStatus = 'ready';
    } catch (e) {
      if (mine !== epSeq) return;
      epError = message(e);
      epStatus = 'error';
    }
  }

  const movieWatch = $derived(watchState({ originalState: moviePlayable?.originalState ?? null, versions: versions ?? undefined, sources: sources ?? undefined }));
  const versionChips = $derived((versions ?? []).flatMap((v) => versionLabel(v.slot, v.state, v) ?? []).concat(versions ? [] : moviePlayable?.originalState ? (versionLabel('original', moviePlayable.originalState) ?? []) : []));
  const season = $derived(seasons.find((s) => s.id === seasonId));

  let target = $state<{ playableId: number; label: string; opener: HTMLElement | null } | null>(null);

  // início da série: o primeiro episódio da temporada aberta que já dá para assistir
  const firstWatchable = $derived(episodes.find((e) => e.playableId && watchState({ originalState: e.state }).canWatch) ?? null);
  const serieWhy = $derived(seasonWhy(episodes));

  // botão principal ("Assistir", "Continuar", "Assistir de novo"); sem ele o motivo aparece ao lado
  const start = $derived(
    isEpisodic
      ? firstWatchable?.playableId ? { playableId: firstWatchable.playableId, code: episodeLabel(season?.number ?? 0, firstWatchable.number) } : null
      : moviePlayable && movieWatch.canWatch ? { playableId: moviePlayable.id, code: null } : null,
  );
  // limite conhecido: o próximo episódio em outra temporada não está em `episodes`, e a data dele não aparece
  const airDateOf = (episodeId: number) => episodes.find((e) => e.id === episodeId)?.airDate ?? null;
  const action = $derived(mainAction({ kind: isEpisodic ? 'series' : 'movie', progress, start, progressCode, next, airDateOf }));
  const go = $derived(action && action.kind !== 'blocked' ? action : null); // o botão que leva ao vídeo; sem ele, desligado
  const whyNot = $derived(action?.reason ?? (isEpisodic ? (epStatus === 'ready' ? serieWhy : null) : movieWatch.reason));
  // "Assistir junto" abre a sala para o mesmo vídeo do botão principal, do início
  const watchTogether = (opener: HTMLElement) =>
    go?.playableId != null && (target = { playableId: go.playableId, label: go.code ? `${title?.name}, ${go.code}` : (title?.name ?? ''), opener });

  // "visto" do filme e da temporada aberta, sempre pelo que está gravado agora
  const movieSeen = $derived(!!moviePlayable && progress?.playableId === moviePlayable.id && progress.finished);
  const seasonReady = $derived(episodes.flatMap((e) => (e.playableId !== null && watchState({ originalState: e.state }).canWatch ? [e.playableId] : [])));
  const seasonSeen = $derived.by(() => {
    void $changes;
    return !!title && seasonReady.length > 0 && seasonReady.every((id) => readVideoProgress(id, title!.id)?.finished);
  });

  function toggleMovie(button: HTMLElement) {
    if (!title || !moviePlayable) return;
    const was = movieSeen;
    const undo = was ? markUnseen(title.id, [moviePlayable.id]) : markSeen(title.id, [moviePlayable.id]);
    showNotice(`${title.name} marcado como ${was ? 'não visto' : 'visto'}`, undo, () => button.focus({ preventScroll: true }));
  }
  function toggleSeason(button: HTMLElement) {
    if (!title) return;
    const was = seasonSeen;
    const undo = was ? markUnseen(title.id, seasonReady) : markSeen(title.id, seasonReady);
    const name = season?.name ?? `Temporada ${season?.number ?? ''}`.trim();
    showNotice(`${name} marcada como ${was ? 'não vista' : 'vista'}`, undo, () => button.focus({ preventScroll: true }));
  }

  let backdropOk = $state(false);
  let backdropBroken = $state(false);
  let posterBroken = $state(false);
  $effect(() => {
    void title?.id;
    backdropOk = backdropBroken = posterBroken = false;
  });
</script>

<svelte:head><title>{title ? `${title.name} | Friend Cine` : 'Título | Friend Cine'}</title></svelte:head>

{#if status === 'loading'}
  <div class="page-top page-x" aria-busy="true">
    <div class="sk-head">
      <div class="sk-poster"><Skeleton height="100%" /></div>
      <div class="sk-text"><Skeleton width="70%" height="2.4rem" /><Skeleton width="45%" /><Skeleton height="var(--tap)" /><Skeleton width="90%" height="4rem" /></div>
    </div>
  </div>
{:else if status === 'missing'}
  <div class="page-top page-x">
    <EmptyState title="Título não encontrado" text="Ele pode ter sido apagado ou o endereço está errado." icon="search">
      <Button variant="primary" href="/catalogo">Voltar ao catálogo</Button>
    </EmptyState>
  </div>
{:else if status === 'error'}
  <div class="page-top page-x"><ErrorState message={errorText} onretry={() => attempt++} /></div>
{:else if title}
  <section class="top" aria-labelledby="titulo">
    {#if title.backdropUrl && !backdropBroken}
      <img class="backdrop" class:loaded={backdropOk} src={title.backdropUrl} alt="" fetchpriority="high" onload={() => (backdropOk = true)} onerror={() => (backdropBroken = true)} />
    {/if}
    <div class="shade" aria-hidden="true"></div>
    <div class="grid page-x" class:backdrop-on={title.backdropUrl && !backdropBroken}>
      <div class="poster">
        {#if title.posterUrl && !posterBroken}
          <img src={title.posterUrl} alt="" onerror={() => (posterBroken = true)} />
        {:else}
          <span class="fallback">{title.name}</span>
        {/if}
      </div>
      <div class="head">
        <h1 id="titulo"><TitleName name={title.name} logoUrl={title.logoUrl} /></h1>
        <p class="meta">
          {#if title.year}<span>{title.year}</span>{/if}
          {#if title.runtime}<span>{formatDuration(title.runtime * 60)}</span>{/if}
          <span class="kind">{kinds[title.kind]}</span>
          <TitleBadges {title} />
        </p>
      </div>
      <!-- ordem dos serviços de streaming: título e selos, ações, sinopse, ficha; coleções e gêneros fecham -->
      <div class="body">
        {#if isEpisodic || moviePlayable || title.kind === 'movie' || title.kind === 'other'}
          <div class="actions">
            {#if go}
              <Button variant="primary" icon="play" href={`/assistir/${go.playableId}`}>{go.label}</Button>
              <Button onclick={(e) => watchTogether(e.currentTarget as HTMLElement)}>Assistir junto</Button>
              {#if moviePlayable}
                <Button variant="ghost" icon={movieSeen ? 'close' : 'check'} onclick={(e) => toggleMovie(e.currentTarget as HTMLElement)}>{movieSeen ? 'Marcar como não visto' : 'Marcar como visto'}</Button>
              {/if}
            {:else}
              <Button variant="primary" class="off" icon="play" aria-disabled="true" aria-describedby={whyNot ? 'play-why' : undefined} onclick={(e) => e.preventDefault()}>{action?.label ?? 'Assistir'}</Button>
              {#if whyNot}<p class="why" id="play-why" role="status"><Icon name="alert" size={18} />{whyNot}</p>{/if}
              <Button disabled aria-describedby={whyNot ? 'play-why' : undefined}>Assistir junto</Button>
            {/if}
            <Trailer name={title.name} trailerKey={title.trailerKey} />
            {#if $canEditTitles}<Button variant="ghost" href={`/admin/titulos/${title.id}`}>Editar</Button>{/if}
          </div>
          {#if !isEpisodic}<Notice />{/if}
          {#if !isEpisodic && versionChips.length}
            <ul class="versions" aria-label="Versões">
              {#each versionChips as chip (chip)}<li>{chip}</li>{/each}
            </ul>
          {/if}
        {:else}
          <div class="actions">
            <Trailer name={title.name} trailerKey={title.trailerKey} />
            {#if $canEditTitles}<Button variant="ghost" href={`/admin/titulos/${title.id}`}>Editar</Button>{/if}
          </div>
        {/if}
        <TitleFacts {title}>
          {#if title.overview}<p class="overview">{title.overview}</p>{/if}
        </TitleFacts>
        {#if title.collectionPaths.length}
          <nav class="trail" aria-label="Coleções">
            <ul>
              {#each title.collectionPaths as path, n (n)}
                <li>
                  {#each path as c, i (c.id)}
                    {#if i > 0}<span aria-hidden="true">›</span>{/if}<a href={`/colecao/${c.id}`}>{c.name}</a>
                  {/each}
                </li>
              {/each}
            </ul>
          </nav>
        {/if}
        {#if title.categories.length || title.genres.length || title.tags.length}
          <ul class="links" aria-label="Categorias, gêneros e etiquetas">
            {#each title.categories as c (c.id)}<li><a class="category" href={`/catalogo${toQuery({ ...DEFAULT_FILTERS, category: c.slug })}`}>{c.name}</a></li>{/each}
            {#each title.genres as g (g.id)}<li><a href={`/catalogo${toQuery({ ...DEFAULT_FILTERS, genre: g.id })}`}>{g.name}</a></li>{/each}
            {#each title.tags as t (t.id)}<li><a class="tag" href={`/catalogo${toQuery({ ...DEFAULT_FILTERS, tag: t.id })}`}>{t.name}</a></li>{/each}
          </ul>
        {/if}
      </div>
    </div>
  </section>

  {#if isEpisodic}
    <section class="episodes page-x" aria-labelledby="eps">
      <div class="eps-head">
        <h2 id="eps">Episódios</h2>
        {#if seasonReady.length}
          <Button variant="ghost" icon={seasonSeen ? 'close' : 'check'} onclick={(e) => toggleSeason(e.currentTarget as HTMLElement)}>{seasonSeen ? 'Marcar temporada como não vista' : 'Marcar temporada como vista'}</Button>
        {/if}
      </div>
      <SeasonPicker {seasons} selected={seasonId} onselect={(id) => (seasonId = id)} />
      <div class="list" aria-busy={epStatus === 'loading'}>
        {#if epStatus === 'error'}
          <ErrorState message={epError} onretry={() => epAttempt++} />
        {:else if epStatus === 'loading'}
          {#each [1, 2, 3] as n (n)}<div class="sk-row"><Skeleton height="100%" /></div>{/each}
        {:else if episodes.length === 0}
          <EmptyState title="Nenhum episódio nesta temporada" icon="play" />
        {:else}
          <EpisodeList {episodes} runtime={title.runtime} titleId={title.id} />
        {/if}
      </div>
      <Notice />
    </section>
  {:else if title.kind !== 'movie' && title.kind !== 'other' && !moviePlayable}
    <div class="page-x"><EmptyState title="Nenhum episódio ainda" text={$canOpenIncoming ? 'Envie arquivos na Entrada da administração.' : 'Quando houver episódios, eles aparecem aqui.'} icon="play" /></div>
  {/if}
  {#if title.credits.cast.length || colRails.length || similar.length}
    <div class="similar">
      <CastRail cast={title.credits.cast} />
      {#each colRails as c (c.id)}
        <TitleRail id={`colecao-${c.id}`} title={c.name} items={c.titles} more={`/colecao/${c.id}`} />
      {/each}
      {#if similar.length}<TitleRail id="parecidos" title="Parecidos" items={similar} />{/if}
    </div>
  {/if}
{/if}

<WatchTogether {target} onclose={() => (target = null)} />

<style>
  .similar {
    display: grid;
    gap: clamp(28px, 4vw, 44px);
    padding: clamp(28px, 4vw, 44px) 0 64px;
  }
  .top {
    position: relative;
    display: flex;
    align-items: flex-end;
    min-height: clamp(440px, 118vw, 560px);
    overflow: hidden;
    background: linear-gradient(to bottom, var(--surface), var(--bg));
  }
  /* com fundo, o resto da coluna é a cor da página, para a faixa terminar sem degrau */
  .top:has(.backdrop) {
    background: var(--bg);
  }
  /* celular: o fundo é uma faixa 16:9 no topo, inteira e sem zoom; cobrir a coluna toda recortava uma fatia estreita */
  .backdrop {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    object-position: 50% 25%;
    opacity: 0;
    transition: opacity 0.6s var(--ease);
  }
  .backdrop.loaded {
    opacity: 1;
  }
  .shade {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    aspect-ratio: 16 / 9;
    background: linear-gradient(to top, var(--bg) 0%, color-mix(in srgb, var(--bg) 40%, transparent) 35%, transparent 70%),
      linear-gradient(to bottom, color-mix(in srgb, var(--bg) 55%, transparent) 0%, transparent 30%);
  }
  /* celular: uma coluna, título e selos em largura total. Com fundo, o pôster sai e o fundo aparece numa faixa acima do
     título; sem fundo, o pôster pequeno fica acima */
  .grid {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'poster' 'head' 'body';
    gap: 16px;
    align-items: end;
    width: 100%;
    padding-top: calc(var(--header-h) + 24px);
    padding-bottom: 28px;
  }
  .grid.backdrop-on {
    grid-template-areas: 'head' 'body';
    padding-top: max(calc(var(--header-h) + 24px), calc(56.25vw - 32px));
  }
  .backdrop-on .poster {
    display: none;
  }
  .poster {
    grid-area: poster;
    width: 96px;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow-float);
  }
  .poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 6px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .head {
    grid-area: head;
    display: grid;
    gap: 8px;
  }
  h1 {
    --logo-h: 80px;
    font-size: clamp(var(--text-xl), 7.5vw, var(--text-2xl));
    line-height: 1.05;
    letter-spacing: -0.035em;
    text-shadow: 0 2px 24px rgb(0 0 0 / 0.5);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    font-weight: 600;
  }
  .kind {
    padding: 2px 10px;
    border: 1px solid color-mix(in srgb, var(--text) 45%, transparent);
    border-radius: var(--radius-xs);
    font-size: var(--text-sm);
  }
  /* chips de 32 px de desenho; o ::after leva a área de toque a 44 px, e o vão de 12 px entre linhas impede que se sobreponham */
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 12px 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .links a,
  .trail a {
    position: relative;
  }
  .links a::after,
  .trail a::after {
    content: '';
    position: absolute;
    inset: -6px 0;
  }
  .links a {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 8px;
    border-radius: var(--radius-xs);
    color: var(--muted);
    font-weight: 500;
    text-decoration: none;
    text-underline-offset: 4px;
  }
  .links a:hover {
    color: var(--text);
    text-decoration: underline;
  }
  /* categoria é o que monta as seções do início: leva contorno, para não se confundir com o gênero */
  .links a.category {
    padding: 0 12px;
    border: 1px solid color-mix(in srgb, var(--text) 35%, transparent);
    border-radius: var(--radius-pill);
    color: var(--text);
    font-weight: 600;
  }
  .links a.category:hover {
    border-color: var(--text);
  }
  .trail ul {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .trail li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 4px;
  }
  .trail a {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    color: var(--muted);
    font-size: var(--text-ui);
    font-weight: 600;
    text-decoration: none;
    text-underline-offset: 4px;
  }
  .trail a:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .trail span {
    color: var(--muted);
  }
  /* etiqueta se distingue do gênero pelo "#", sem depender de cor */
  .tag::before {
    content: '#';
    margin-right: 1px;
    opacity: 0.7;
  }
  .body {
    grid-area: body;
    display: grid;
    justify-items: start;
    gap: 16px;
    max-width: 82ch;
  }
  /* as ações ganharam o "Marcar como visto": a coluna cabe a linha inteira, e o texto continua com a medida de leitura */
  .overview {
    max-width: 64ch;
    font-size: 1.0625rem;
    line-height: 1.5;
    text-shadow: 0 1px 12px rgb(0 0 0 / 0.6);
  }
  /* celular: o principal em largura total; as outras ações na linha de baixo, com Editar por último e mais leve */
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    width: 100%;
  }
  .actions > :global(.btn.primary) {
    flex: 1 0 100%;
  }
  .actions > :global(.btn:not(.primary)) {
    padding-inline: 16px;
  }
  .actions > :global(.btn.ghost) {
    padding-inline: 12px;
  }
  /* sem versão pronta: contorno tracejado e texto apagado, para não se ler como o botão principal ligado */
  .actions > :global(.btn.primary.off) {
    border: 1px dashed var(--line);
    background: transparent;
    color: var(--muted);
  }
  /* o motivo fica colado no botão que ele explica; no desktop desce para baixo da linha de ações */
  .why {
    flex: 1 0 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .why :global(svg) {
    flex: none;
    color: var(--warn);
  }
  .versions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .versions li {
    padding: 4px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--surface) 80%, transparent);
    color: var(--muted);
    font-size: var(--text-ui);
  }

  .episodes {
    display: grid;
    gap: 16px;
    padding-top: 8px;
    padding-bottom: 64px;
  }
  /* com trilhos depois, o espaço entre as seções é o deles */
  .episodes:has(+ .similar) {
    padding-bottom: 0;
  }
  .list {
    min-height: 120px;
  }
  .eps-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
  }
  /* o ícone alinha com a borda do título, não com o respiro do botão */
  .eps-head > :global(.btn.ghost) {
    margin-inline: -12px;
    padding-inline: 12px;
  }
  /* o esqueleto segue o desenho do celular: faixa do fundo, título e ações em largura total */
  .sk-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding-top: calc(50vw - var(--header-h) - 24px);
  }
  .sk-poster {
    display: none;
    aspect-ratio: 2 / 3;
  }
  .sk-text {
    display: grid;
    gap: 12px;
    align-content: start;
  }
  .sk-row {
    height: 80px;
    margin-top: 16px;
  }

  @media (min-width: 720px) {
    .top {
      min-height: min(80vh, 52vw);
    }
    .backdrop,
    .shade {
      inset: 0;
      height: 100%;
      aspect-ratio: auto;
    }
    .backdrop {
      object-position: 50% 20%;
    }
    .shade {
      background:
        linear-gradient(to top, var(--bg) 0%, color-mix(in srgb, var(--bg) 80%, transparent) 38%, color-mix(in srgb, var(--bg) 25%, transparent) 75%),
        linear-gradient(to right, color-mix(in srgb, var(--bg) 80%, transparent) 0%, color-mix(in srgb, var(--bg) 30%, transparent) 50%, transparent 80%);
    }
    .grid,
    .grid.backdrop-on {
      grid-template-columns: clamp(170px, 18vw, 260px) minmax(0, 1fr);
      grid-template-areas: 'poster head' 'poster body';
      padding-top: calc(var(--header-h) + 24px);
      gap: 14px 32px;
      align-items: end;
      padding-bottom: clamp(40px, 5vw, 72px);
    }
    .poster,
    .backdrop-on .poster {
      display: block;
      width: auto;
      /* o pôster ocupa as duas linhas e encosta no topo do título; no fim ele caía ao lado da sinopse */
      align-self: start;
    }
    .head {
      align-self: end;
    }
    .actions {
      width: auto;
      gap: 8px 16px;
    }
    .actions > :global(.btn.primary) {
      flex: none;
    }
    .why {
      order: 1;
    }
    .actions > :global(.btn:not(.primary)) {
      padding-inline: 20px;
    }
    .actions > :global(.btn.ghost) {
      padding-inline: 12px;
    }
    .body {
      align-self: start;
    }
    h1 {
      --logo-w: 460px;
      --logo-h: clamp(96px, 11vw, 150px);
      font-size: clamp(var(--text-3xl), 4vw, var(--text-4xl));
    }
    .sk-head {
      grid-template-columns: 220px 1fr;
      padding-top: 0;
    }
    .sk-poster {
      display: block;
    }
  }
</style>
