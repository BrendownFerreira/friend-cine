<script lang="ts">
  import { beforeNavigate } from '$app/navigation';
  import { untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import { readProgress, resumeFrom } from '../../../lib/assistir/progress';
  import { trackProgress } from '../../../lib/assistir/track';
  import Player from '../../../lib/player/Player.svelte';
  import type { PlayerAdapter } from '../../../lib/sala/sync';
  import { episodeLabel, pickRoomSource } from '../../../lib/titulo/playable-state';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Icon from '../../../lib/ui/Icon.svelte';
  import Spinner from '../../../lib/ui/Spinner.svelte';
  import { formatClock } from '../../../lib/ui/format';

  let { data } = $props();

  const RESUME_NOTICE_MS = 8000;

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let errorText = $state('');
  let attempt = $state(0);
  let detail = $state<Awaited<ReturnType<typeof loadPlayable>> | null>(null);
  // posição de onde o vídeo retomou; a faixa "Retomando de ..." vale por RESUME_NOTICE_MS
  let resumedAt = $state<number | null>(null);
  let adapter: PlayerAdapter | undefined;
  let stop: (() => void) | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  const loadPlayable = (id: number) => apiCall('getPlayable', { params: { id } });
  const source = $derived(detail ? pickRoomSource(detail.sources) : null);
  // a API não normaliza: nome nulo ou vazio é "sem nome"
  const episodeName = $derived(detail?.episode?.name?.trim() || null);

  $effect(() => {
    const id = data.id;
    void attempt;
    untrack(() => load(id));
  });
  // ao sair por navegação o Player ainda está montado, e a última posição se lê dele; na limpeza do efeito o hls.js
  // já zerou o vídeo e a gravação seria descartada. A limpeza fica como rede de segurança (fechar a aba é com o pagehide).
  // Sair da página (willUnload) é do pagehide: soltar o rastreio aqui o deixaria morto se a página voltar do bfcache.
  // Mesmo caminho (só hash ou query): a página continua e o rastreio também.
  beforeNavigate((nav) => {
    if (nav.willUnload || nav.to?.url.pathname === nav.from?.url.pathname) return;
    resetPlayback();
  });
  $effect(() => resetPlayback);

  function resetPlayback() {
    stop?.();
    stop = null;
    adapter = undefined;
    clearTimeout(noticeTimer);
    resumedAt = null;
  }

  let seq = 0;
  async function load(id: number | null) {
    const mine = ++seq;
    resetPlayback();
    detail = null;
    if (id === null) return void (status = 'missing');
    status = 'loading';
    try {
      const d = await loadPlayable(id);
      if (mine !== seq) return;
      detail = d;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      if (e instanceof ApiClientError && e.code === 'NOT_FOUND') status = 'missing';
      else {
        errorText = e instanceof ApiClientError ? e.message : 'Algo deu errado';
        status = 'error';
      }
    }
  }

  // uma vez por montagem do Player: o {#key} remonta ao trocar de vídeo e isto roda de novo
  function onready(a: PlayerAdapter) {
    if (!detail || !source) return;
    const { title, playable } = detail;
    stop?.(); // nunca duas ligações para o mesmo adaptador
    adapter = a;
    const startAt = resumeFrom(readProgress(title.id), playable.id);
    if (startAt > 0) {
      a.seek(startAt);
      resumedAt = startAt;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => (resumedAt = null), RESUME_NOTICE_MS);
    }
    // autoplay bloqueado: o player fica parado no play
    Promise.resolve(a.play()).catch(() => {});
    stop = trackProgress(a, { titleId: title.id, playableId: playable.id, duration: source.duration });
  }

  function fromStart() {
    adapter?.seek(0);
    clearTimeout(noticeTimer);
    resumedAt = null;
  }
</script>

<svelte:head><title>{detail ? `${detail.title.name} | Friend Cine` : 'Assistir | Friend Cine'}</title></svelte:head>

{#if status === 'loading'}
  <section class="page-top page-x center"><Spinner label="Abrindo o vídeo" /></section>
{:else if status === 'missing'}
  <section class="page-top page-x">
    <EmptyState title="Vídeo não encontrado" text="Ele pode ter sido removido ou o link está incorreto." icon="alert">
      <Button variant="primary" href="/catalogo">Ver o catálogo</Button>
    </EmptyState>
  </section>
{:else if status === 'error'}
  <section class="page-top page-x"><ErrorState message={errorText} onretry={() => attempt++} /></section>
{:else if detail}
  {#if source}
    <section class="watch page-x" aria-labelledby="assistir-titulo">
      <div class="col">
        <div class="frame">
          {#if resumedAt !== null}
            <div class="resume" role="status">
              <span>Retomando de {formatClock(resumedAt)}</span>
              <button type="button" onclick={fromStart}>Começar do início</button>
            </div>
          {/if}
          {#key detail.playable.id}
            <Player src={source.masterUrl} thumbs={source.thumbsUrl} poster={detail.title.backdropUrl ?? detail.title.posterUrl} title={detail.title.name} {onready} />
          {/key}
        </div>
        <header class="info">
          <a class="back" href={`/titulo/${detail.title.id}`}><Icon name="chevron-left" size={18} />{detail.title.name}</a>
          <h1 id="assistir-titulo">{detail.title.name}</h1>
          {#if detail.episode}
            <p class="episode"><strong>{episodeLabel(detail.episode.seasonNumber, detail.episode.number)}</strong>{#if episodeName}<span>{episodeName}</span>{/if}</p>
          {/if}
        </header>
      </div>
    </section>
  {:else}
    <section class="page-top page-x">
      <EmptyState title="Este vídeo ainda não tem uma versão pronta" text="Assim que a conversão terminar, ele fica disponível aqui." icon="alert">
        <Button href={`/titulo/${detail.title.id}`}>Abrir o título</Button>
      </EmptyState>
    </section>
  {/if}
{/if}

<style>
  .center {
    display: grid;
    place-items: center;
    min-height: 60dvh;
  }
  .watch {
    padding-top: var(--header-h);
    padding-bottom: 32px;
  }
  .frame {
    position: relative;
    /* vídeo de borda a borda no celular */
    margin-inline: calc(-1 * var(--gutter));
  }
  /* canto de cima, longe da barra de posição; o selo e o aviso do player ficam no meio e à direita */
  .resume {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 4px;
    max-width: calc(100% - 24px);
    padding: 0 4px 0 14px;
    border-radius: 999px;
    background: color-mix(in srgb, #000 78%, transparent);
    color: #fff;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .resume button {
    min-height: var(--tap);
    padding: 0 12px;
    border: 0;
    border-radius: 999px;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  .resume button:hover {
    text-decoration: underline;
  }
  .resume button:focus-visible {
    outline-offset: -3px;
  }
  .info {
    display: grid;
    gap: 4px;
    justify-items: start;
    margin-top: 12px;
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
    font-size: var(--text-xl);
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .episode {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    margin: 0;
    color: var(--muted);
  }
  .episode strong {
    color: var(--text);
  }

  @media (min-width: 900px) {
    .col {
      /* o vídeo cabe na altura sem cortar os controles; sem painel ao lado, a coluna fica no centro */
      width: min(100%, calc((100dvh - var(--header-h) - 140px) * 16 / 9));
      margin-inline: auto;
    }
    .frame {
      margin-inline: 0;
    }
  }
</style>
