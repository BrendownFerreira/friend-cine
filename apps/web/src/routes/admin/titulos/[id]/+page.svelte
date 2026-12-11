<script lang="ts">
  import type { EpisodeListItem, SeasonListItem, Title, TitleDetail } from '@friend-cine/shared';
  import { beforeNavigate, goto } from '$app/navigation';
  import { untrack } from 'svelte';
  import { canOpenIncoming } from '../../../../lib/admin/access';
  import { ApiClientError, apiCall } from '../../../../lib/api';
  import Confirm from '../../../../lib/editor/Confirm.svelte';
  import MetadataForm from '../../../../lib/editor/MetadataForm.svelte';
  import PlayablePanel from '../../../../lib/editor/PlayablePanel.svelte';
  import RemoveTitle from '../../../../lib/editor/RemoveTitle.svelte';
  import Section from '../../../../lib/editor/Section.svelte';
  import TmdbEpisodesSync from '../../../../lib/editor/TmdbEpisodesSync.svelte';
  import TmdbRefresh from '../../../../lib/editor/TmdbRefresh.svelte';
  import TorrentRefs from '../../../../lib/editor/TorrentRefs.svelte';
  import { canManageTorrents } from '../../../../lib/editor/torrent-refs';
  import { openingSeasonId } from '../../../../lib/titulo/playable-state';
  import SeasonPicker from '../../../../lib/titulo/SeasonPicker.svelte';
  import Button from '../../../../lib/ui/Button.svelte';
  import EmptyState from '../../../../lib/ui/EmptyState.svelte';
  import Icon from '../../../../lib/ui/Icon.svelte';
  import ErrorState from '../../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../../lib/ui/Skeleton.svelte';

  let { data } = $props();

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado');

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let errorText = $state('');
  let title = $state<TitleDetail | null>(null);
  let seasons = $state<SeasonListItem[]>([]);
  let seasonId = $state(0);
  let episodes = $state<EpisodeListItem[]>([]);
  let playableId = $state<number | null>(null);
  let attempt = $state(0);
  let dirty = $state(false);
  let refsKey = $state(0); // soma 1 quando o painel do vídeo muda arquivos: "Origem dos arquivos" lê de novo

  const episodic = $derived(!!title && title.playables.every((p) => p.episodeId !== null) && seasons.length > 0);
  // fora do `episodic` de propósito: o caso principal do botão é a série do TMDB que ainda não tem temporada nenhuma
  const tmdbSeries = $derived(!!title && title.kind === 'series' && title.tmdbKind === 'tv' && title.tmdbId !== null);

  $effect(() => {
    const id = data.id;
    void attempt;
    untrack(() => load(id));
  });
  let seq = 0;
  async function load(id: number | null) {
    const mine = ++seq;
    title = null;
    seasons = episodes = [];
    seasonId = 0;
    playableId = null;
    if (id === null) return void (status = 'missing');
    status = 'loading';
    try {
      const t = await apiCall('getTitle', { params: { id } });
      const movie = t.playables.find((p) => p.episodeId === null);
      const s = !movie && t.kind === 'series' ? (await apiCall('listSeasons', { params: { id }, query: { pageSize: 100 } })).items : [];
      if (mine !== seq) return;
      title = t;
      seasons = [...s].sort((a, b) => a.number - b.number);
      seasonId = openingSeasonId(seasons); // a primeira com arquivo, como na página da série
      playableId = movie?.id ?? t.playables[0]?.id ?? null;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      status = e instanceof ApiClientError && e.code === 'NOT_FOUND' ? 'missing' : 'error';
      errorText = message(e);
    }
  }

  let epStatus = $state<'loading' | 'ready' | 'error'>('ready');
  let epAttempt = $state(0);
  let epSeq = 0;
  $effect(() => {
    const id = seasonId;
    void epAttempt;
    if (id) untrack(() => loadEpisodes(id));
  });
  async function loadEpisodes(id: number, keep = false) {
    const mine = ++epSeq;
    epStatus = 'loading';
    try {
      const r = await apiCall('listEpisodes', { params: { id }, query: { pageSize: 200 } });
      if (mine !== epSeq) return;
      episodes = [...r.items].sort((a, b) => a.number - b.number);
      // ao trocar de temporada, o vídeo selecionado passa a ser o primeiro episódio com arquivo; ao reler a mesma, fica o que está se ainda existe
      if (!(keep && episodes.some((e) => e.playableId !== null && e.playableId === playableId))) playableId = episodes.find((e) => e.playableId)?.playableId ?? null;
      epStatus = 'ready';
    } catch {
      if (mine !== epSeq) return;
      epStatus = 'error';
    }
  }

  // depois da sincronização com o TMDB: só temporadas e episódios, sem `load()` (que zera o título e desmonta o formulário com a edição não salva)
  async function reread() {
    if (!title) return;
    const id = title.id;
    const items = (await apiCall('listSeasons', { params: { id }, query: { pageSize: 100 } })).items.toSorted((a, b) => a.number - b.number);
    if (title?.id !== id) return;
    seasons = items;
    if (items.some((s) => s.id === seasonId)) await loadEpisodes(seasonId, true);
    else seasonId = openingSeasonId(items); // a escolhida deixou de existir: o efeito carrega a de abertura
  }

  // índice do topo: só as seções que esta página mostra agora
  const sections = $derived(
    title
      ? [
          { id: 'dados', label: 'Dados' },
          ...(title.tmdbId !== null ? [{ id: 'tmdb', label: 'TMDB' }] : []),
          ...(playableId !== null
            ? [
                { id: 'versoes', label: 'Versões' },
                { id: 'audios', label: 'Áudios' },
                { id: 'legendas', label: 'Legendas' },
                { id: 'origem', label: 'Arquivos de origem' },
              ]
            : []),
          ...($canManageTorrents ? [{ id: 'origem-torrent', label: 'Torrent de origem' }] : []),
          { id: 'remover', label: 'Remover' },
        ]
      : [],
  );

  const onsaved = (t: Title) => title && (title = { ...title, ...t });
  // o título sumiu: nada a salvar, então a saída não pergunta
  const removed = () => {
    dirty = false;
    void goto('/admin/titulos');
  };

  // alterações não salvas: a saída pede confirmação (links internos aqui, aba fechada pelo aviso do navegador)
  let leaving = $state<URL | null>(null);
  beforeNavigate(({ cancel, to, type }) => {
    if (!dirty) return;
    cancel();
    if (type !== 'leave' && to) leaving = to.url;
  });
  async function leave() {
    const url = leaving;
    leaving = null;
    dirty = false;
    if (url) await goto(url);
  }
</script>

<svelte:head><title>{title ? `Editar ${title.name}` : 'Editar título'} | Administração | Friend Cine</title></svelte:head>
<svelte:window onbeforeunload={(e) => dirty && e.preventDefault()} />

<div class="wrap" class:dirty>
  {#if status === 'loading'}
    <div aria-busy="true" class="sk"><Skeleton width="40%" height="2.4rem" /><Skeleton height="320px" /></div>
  {:else if status === 'missing'}
    <EmptyState illustration="NaoEncontrado" title="Título não encontrado" text="Ele pode ter sido apagado ou o endereço está errado." icon="search">
      <Button variant="primary" href="/admin/titulos">Voltar à lista de títulos</Button>
    </EmptyState>
  {:else if status === 'error'}
    <ErrorState message={errorText} onretry={() => attempt++} />
  {:else if title}
    <header class="head">
      <nav class="back-row" aria-label="Voltar">
        <a class="back" href="/admin/titulos"><Icon name="chevron-left" size={18} />Títulos</a>
        <a class="back" href={`/titulo/${title.id}`}>Ver no site</a>
      </nav>
      <h1>Editar título</h1>
      <p class="sub">{title.name}</p>
    </header>

    <nav class="toc" aria-label="Seções do editor">
      <ul>
        {#each sections as s (s.id)}<li><a href="#{s.id}">{s.label}</a></li>{/each}
      </ul>
    </nav>

    <div class="cols">
      <div class="col">
        <Section id="dados" title="Dados do título">
          {#key title.id}
            <MetadataForm {title} bind:dirty {onsaved} />
          {/key}
        </Section>
        <div class="danger"><RemoveTitle id={title.id} name={title.name} {episodic} ondone={removed} /></div>
      </div>

      <div class="col">
        {#if title.tmdbId !== null}
          <TmdbRefresh titleId={title.id} onrefreshed={onsaved} />
        {/if}
        {#if tmdbSeries}
          <TmdbEpisodesSync titleId={title.id} onsynced={reread} />
        {/if}
        {#if episodic}
          <Section title="Qual episódio">
            <div class="pick">
              <SeasonPicker {seasons} selected={seasonId} onselect={(id) => (seasonId = id)} />
              {#if epStatus === 'error'}
                <ErrorState title="Não foi possível carregar os episódios" message="Tente de novo." onretry={() => epAttempt++} />
              {:else}
                <div class="eps" role="group" aria-label="Episódios" aria-busy={epStatus === 'loading'}>
                  {#each episodes as e (e.id)}
                    <button type="button" aria-pressed={e.playableId !== null && e.playableId === playableId} disabled={e.playableId === null} onclick={() => (playableId = e.playableId)}>
                      {e.number}{#if e.playableId === null}<span class="none">sem arquivo</span>{/if}
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          </Section>
        {/if}

        {#if playableId !== null}
          {#key playableId}
            <PlayablePanel {playableId} onchanged={() => refsKey++} />
          {/key}
        {:else if !episodic || epStatus === 'ready'}
          <EmptyState illustration="TelaVazia" title="Nenhum vídeo ainda" text="Envie arquivos pela Entrada e classifique-os neste título." icon="play">
            {#if $canOpenIncoming}<Button href="/admin/entrada">Ir para a Entrada</Button>{/if}
          </EmptyState>
        {/if}
        <!-- é do título inteiro, não do episódio escolhido: fica fora do {#key playableId} -->
        <TorrentRefs titleId={title.id} reloadKey={refsKey} />
      </div>
    </div>
  {/if}
</div>

<Confirm
  open={leaving !== null}
  title="Sair sem salvar?"
  text="Você alterou os dados do título e ainda não salvou. Se sair agora, essas alterações se perdem."
  confirmLabel="Sair sem salvar"
  cancelLabel="Continuar editando"
  danger
  onconfirm={leave}
  oncancel={() => (leaving = null)}
/>

<style>
  .wrap {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
    padding-bottom: 64px;
    align-content: start;
  }
  /* a barra de salvar presa ao rodapé não cobre o fim da página */
  .wrap.dirty {
    padding-bottom: calc(64px + var(--tap) + 24px + var(--safe-bottom));
  }
  .head {
    display: grid;
    gap: 4px;
  }
  .back-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: var(--tap);
    margin-left: -6px;
    padding-right: 8px;
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
    text-decoration: none;
  }
  .back:hover {
    color: var(--text);
  }
  h1 {
    font-size: var(--text-2xl);
  }
  .sub {
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  /* no celular a fileira rola na horizontal até a borda da tela, como as prateleiras */
  .toc {
    margin-inline: calc(var(--gutter-start) * -1) calc(var(--gutter-end) * -1);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .toc ul {
    display: flex;
    gap: 8px;
    width: max-content;
    margin: 0;
    padding: 0 var(--gutter-end) 0 var(--gutter-start);
    list-style: none;
  }
  .toc a {
    display: inline-flex;
    align-items: center;
    min-height: var(--tap);
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    color: var(--muted);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .toc a:hover {
    color: var(--text);
    border-color: var(--muted);
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }
  .col {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    min-width: 0;
  }
  /* só a coluna dos vídeos é contêiner: contêiner cria bloco de contenção, e a barra de salvar (position: fixed) da outra coluna ficaria presa nela */
  .col:last-child {
    container: editor / inline-size;
  }
  .sk {
    display: grid;
    gap: 16px;
  }
  /* uma coluna só: a remoção desce para o fim da página, depois dos vídeos */
  @media (max-width: 1179px) {
    .col:first-child {
      display: contents;
    }
    .danger {
      order: 1;
    }
  }
  .pick {
    display: grid;
    gap: 12px;
  }
  .eps {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .eps button {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: var(--tap);
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: transparent;
    font-weight: 700;
    cursor: pointer;
  }
  .eps button:hover:not(:disabled) {
    border-color: var(--muted);
  }
  .eps button[aria-pressed='true'] {
    background: var(--text);
    border-color: var(--text);
    color: var(--bg);
  }
  .eps button:disabled {
    color: var(--muted);
    cursor: not-allowed;
  }
  .none {
    font-size: var(--text-sm);
    font-weight: 400;
  }
  @media (min-width: 1180px) {
    .cols {
      grid-template-columns: minmax(380px, 460px) minmax(0, 1fr);
      gap: 24px;
    }
  }
</style>
