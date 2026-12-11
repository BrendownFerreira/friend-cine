<script lang="ts">
  import type { TitleListItem } from '@friend-cine/shared';
  import { beforeNavigate, goto } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import EndScreen from '../../../lib/a-seguir/EndScreen.svelte';
  import { loadUpNext, nextNotice, playableChoice, secondsLeft, type UpNextData } from '../../../lib/a-seguir/up-next';
  import { readVideoProgress, resumeFrom, saveProgress } from '../../../lib/assistir/progress';
  import { trackProgress } from '../../../lib/assistir/track';
  import Player from '../../../lib/player/Player.svelte';
  import { renewSource } from '../../../lib/player/recovery';
  import type { PlayerAdapter } from '../../../lib/sala/sync';
  import { episodeLabel, pickRoomSource } from '../../../lib/titulo/playable-state';
  import WatchTogether from '../../../lib/titulo/WatchTogether.svelte';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Icon from '../../../lib/ui/Icon.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';
  import Spinner from '../../../lib/ui/Spinner.svelte';
  import { formatClock, formatDuration } from '../../../lib/ui/format';

  let { data } = $props();

  const RESUME_NOTICE_MS = 8000;
  const COUNTDOWN_MS = 10_000;
  const noData: UpNextData = { next: null, sequel: null, others: [], similar: [] }; // a tela do fim abre de uma vez; as seções chegam com os dados

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let errorText = $state('');
  let attempt = $state(0);
  let detail = $state<Awaited<ReturnType<typeof loadPlayable>> | null>(null);
  // posição de onde o vídeo retomou; a faixa "Retomando de ..." vale por RESUME_NOTICE_MS
  let resumedAt = $state<number | null>(null);
  let adapter: PlayerAdapter | undefined;
  // o Player entrega o adaptador uma vez por montagem (onready); trocar de vídeo só troca o src, e o vídeo novo se liga de novo no $effect abaixo
  let player = $state.raw<PlayerAdapter>();
  let firstId: number | null = null; // vídeo que estava pronto quando o Player entregou o adaptador: esse não espera o `canplay`
  let switching = $state(false); // há um vídeo novo a caminho; o quadro e o cabeçalho continuam os do antigo
  let stop: (() => void) | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  // tela do fim: `endOpen` vale até fechar, recomeçar ou trocar de vídeo; `deadline` é o instante local em que a contagem acaba
  let upNext = $state<UpNextData | null>(null);
  let endOpen = $state(false);
  let deadline = $state<number | null>(null);
  let clock = $state(Date.now());
  let going = false; // a navegação da contagem sai uma vez só
  // "Abrir como sala": o botão só existe com o player pronto; o diálogo leva a posição de agora (só no corpo do pedido)
  let ready = $state(false);
  let roomTarget = $state<{ playableId: number; label: string; opener: HTMLElement | null } | null>(null);
  let roomStart = $state(0);
  let resumeOnCancel = false; // estava tocando quando o diálogo abriu: cancelar volta a tocar

  const loadPlayable = (id: number) => apiCall('getPlayable', { params: { id } });
  const source = $derived(detail ? pickRoomSource(detail.sources) : null);
  // a API não normaliza: nome nulo ou vazio é "sem nome"
  const episodeName = $derived(detail?.episode?.name?.trim() || null);
  const nextId = $derived(upNext?.next?.ready ? upNext.next.playableId : null);
  const left = $derived(deadline === null ? null : secondsLeft(deadline, clock));
  // filme: ano e duração (a do vídeo vale mais que a do TMDB)
  const facts = $derived.by(() => {
    if (!detail || detail.episode) return '';
    const seconds = source?.duration && source.duration > 0 ? source.duration : detail.title.runtime ? detail.title.runtime * 60 : 0;
    return [detail.title.year, seconds ? formatDuration(seconds) : null].filter(Boolean).join(' · ');
  });

  // o relógio só corre enquanto há contagem; a limpeza o solta ao parar e ao sair da página
  $effect(() => {
    if (deadline === null) return;
    clock = Date.now();
    const timer = setInterval(() => (clock = Date.now()), 250);
    return () => clearInterval(timer);
  });
  $effect(() => {
    if (left !== 0 || nextId === null || going) return;
    going = true;
    void goto(`/assistir/${nextId}`);
  });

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
    going = true; // a pessoa já escolheu outro caminho: a contagem não leva ao "próximo" por cima
    // o Player segue montado até o vídeo novo chegar: o antigo para, já que o rastreio dele soltou
    adapter?.pause();
    resetPlayback();
  });
  $effect(() => resetPlayback);

  function resetPlayback() {
    stop?.();
    stop = null;
    adapter = undefined;
    ready = false;
    clearTimeout(noticeTimer);
    resumedAt = null;
  }

  // a tela do fim e a contagem são do vídeo: trocar de vídeo as zera (sair por navegação deixa a tela até a página trocar)
  function resetEnd() {
    endOpen = false;
    deadline = null;
    going = false;
    upNext = null;
  }

  let seq = 0;
  async function load(id: number | null) {
    const mine = ++seq;
    resetPlayback();
    // o Voltar do navegador não passa por `nav:close`: o diálogo do vídeo antigo não sobrevive à troca
    roomTarget = null;
    resumeOnCancel = false;
    // vendo um vídeo: o próximo entra no mesmo Player (a tela cheia sobrevive), e o quadro continua o do antigo até a resposta chegar
    const keep = id !== null && status === 'ready' && detail !== null;
    switching = keep;
    if (!keep) {
      resetEnd();
      detail = null;
      if (id === null) return void (status = 'missing');
      status = 'loading';
    }
    try {
      const d = await loadPlayable(id!);
      if (mine !== seq) return;
      resetEnd();
      switching = false;
      detail = d;
      status = 'ready';
      // em paralelo com o vídeo; nunca rejeita (o que falha vira vazio)
      void loadUpNext(d.playable.id, d.title).then((v) => mine === seq && (upNext = v));
    } catch (e) {
      if (mine !== seq) return;
      resetEnd();
      switching = false;
      detail = null;
      if (e instanceof ApiClientError && e.code === 'NOT_FOUND') status = 'missing';
      else {
        errorText = e instanceof ApiClientError ? e.message : 'Algo deu errado';
        status = 'error';
      }
    }
  }

  // uma vez por montagem do Player; os vídeos seguintes entram pelo mesmo Player, e o $effect abaixo os liga
  function onready(a: PlayerAdapter) {
    if (!detail || !source) return;
    firstId = detail.playable.id;
    player = a;
  }
  // sem versão pronta o Player some, e o adaptador dele com ele
  $effect(() => {
    if (!source) player = undefined;
  });
  // por vídeo: retomada, play, rastreio e o ouvinte de `ended`. O primeiro já está pronto; os seguintes esperam o `canplay`, que é quando o src novo aceita seek e play.
  $effect(() => {
    const a = player;
    const d = detail;
    const src = source;
    if (!a || !d || !src) return;
    return untrack(() => {
      const now = firstId === d.playable.id;
      firstId = null;
      if (now) return begin(a, d, src);
      const off = a.on('canplay', () => {
        off();
        begin(a, d, src);
        // o foco ficou onde a navegação o deixou (corpo ou #conteudo), fora do player, que pode estar em tela cheia: o teclado e o controle remoto voltam a ele
        const at = document.activeElement;
        if (!at || at === document.body || at.id === 'conteudo') focusPlayerNow();
      });
      return () => {
        off();
        release();
      };
    });
  });

  // liga um vídeo ao adaptador e devolve a função que o solta (a mesma é guardada em `stop`)
  function begin(a: PlayerAdapter, d: NonNullable<typeof detail>, src: NonNullable<typeof source>) {
    const { title, playable } = d;
    release(); // nunca duas ligações para o mesmo adaptador
    adapter = a;
    ready = true;
    // o registro deste vídeo (a barra da lista de episódios lê o mesmo); o do título só guarda o último episódio visto
    const startAt = resumeFrom(readVideoProgress(playable.id, title.id), playable.id);
    if (startAt > 0) {
      a.seek(startAt);
      resumedAt = startAt;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => (resumedAt = null), RESUME_NOTICE_MS);
    }
    // autoplay bloqueado: o player fica parado no play
    Promise.resolve(a.play()).catch(() => {});
    const stopTrack = trackProgress(a, { titleId: title.id, playableId: playable.id, duration: src.duration });
    const offEnded = a.on('ended', () => onended(a));
    stop = () => {
      offEnded();
      stopTrack();
    };
    return release;
  }
  function release() {
    stop?.();
    stop = null;
  }

  function onended(a: PlayerAdapter) {
    if (!detail || !source) return;
    // sem duração conhecida, a posição de agora marca o fim; sem isso o vídeo ficaria preso em "Continuar"
    const duration = source.duration && source.duration > 0 ? source.duration : null;
    saveProgress(detail.title.id, { playableId: detail.playable.id, position: duration ?? a.getTime(), duration, finished: true });
    if (endOpen) return; // um segundo `ended` com a tela aberta não reinicia a contagem
    // a contagem arma junto com a tela, para ela abrir já com "Começa em 10 s" (o foco inicial vai ao botão que fica); sem próximo pronto, sem contagem
    clock = Date.now();
    if (nextId !== null) deadline = clock + COUNTDOWN_MS;
    // quem só assistiu (foco no corpo ou na área da página, onde a navegação o deixa) conta como "assistindo": a tela do fim leva o foco à ação principal
    const at = document.activeElement;
    if (!at || at === document.body || at.id === 'conteudo') focusPlayerNow();
    endOpen = true;
  }

  const focusPlayerNow = () => document.querySelector<HTMLElement>('[aria-label="Player de vídeo"]')?.focus({ preventScroll: true });
  // o foco que estava na tela do fim vai para o player, salvo se a pessoa já está noutro lugar
  async function focusPlayer() {
    await tick();
    const at = document.activeElement;
    if (!at || at === document.body) focusPlayerNow();
  }
  function closeEnd() {
    endOpen = false;
    deadline = null;
    void focusPlayer();
  }
  function replay() {
    closeEnd();
    adapter?.seek(0);
    Promise.resolve(adapter?.play()).catch(() => {});
  }
  const cancelCount = () => (deadline = null);
  const watch = (playableId: number) => void goto(`/assistir/${playableId}`);
  // filme (um vídeo) abre o player; série, erro ou sem vídeo pronto abre a página do título
  async function openTitle(t: TitleListItem) {
    going = true; // a navegação só começa depois do getTitle; até lá a contagem não pode levar ao "próximo"
    let to = `/titulo/${t.id}`;
    if (t.kind !== 'series') {
      const choice = await apiCall('getTitle', { params: { id: t.id } }).then(playableChoice, () => null);
      if (choice && 'playableId' in choice) to = `/assistir/${choice.playableId}`;
    }
    void goto(to);
  }

  // pausa para a posição ficar estável enquanto a pessoa preenche; o progresso já gravado (na pausa) vale
  function openRoom(opener: HTMLElement) {
    if (!adapter || !detail) return;
    const { title, episode, playable } = detail;
    roomStart = adapter.isEnded() ? 0 : Math.floor(adapter.getTime()); // vídeo que terminou abre a sala em 0:00, não no último segundo
    resumeOnCancel = !adapter.isPaused();
    adapter.pause();
    roomTarget = { playableId: playable.id, label: episode ? `${title.name}, ${episodeLabel(episode.seasonNumber, episode.number)}` : title.name, opener };
  }
  function cancelRoom() {
    roomTarget = null;
    if (resumeOnCancel) Promise.resolve(adapter?.play()).catch(() => {});
    resumeOnCancel = false;
  }

  function fromStart() {
    adapter?.seek(0);
    clearTimeout(noticeTimer);
    resumedAt = null;
  }
</script>

<svelte:head><title>{detail ? `${detail.title.name} | Friend Cine` : 'Assistir | Friend Cine'}</title></svelte:head>

{#if status === 'loading'}
  <!-- a forma da tela já no carregando: a moldura do vídeo e o título entram no lugar sem a página pular -->
  <section class="watch page-x" aria-busy="true">
    <div class="col">
      <div class="frame"><div class="ghost"><Spinner label="Abrindo o vídeo" /></div></div>
      <div class="ghost-info" aria-hidden="true"><Skeleton width="min(30%, 160px)" height="16px" /><Skeleton width="min(70%, 420px)" height="28px" /><Skeleton width="min(45%, 260px)" height="18px" /></div>
    </div>
  </section>
{:else if status === 'missing'}
  <section class="page-top page-x">
    <EmptyState illustration="NaoEncontrado" title="Vídeo não encontrado" text="Ele pode ter sido removido ou o link está incorreto." icon="alert">
      <Button variant="primary" href="/catalogo">Ver o catálogo</Button>
    </EmptyState>
  </section>
{:else if status === 'error'}
  <section class="page-top page-x"><ErrorState message={errorText} onretry={() => attempt++} /></section>
{:else if detail}
  {#if source}
    <section class="watch page-x" aria-labelledby="assistir-titulo">
      <div class="col">
        <div class="frame" aria-busy={switching}>
          {#if resumedAt !== null}
            <div class="resume" role="status">
              <span>Retomando de {formatClock(resumedAt)}</span>
              <button type="button" onclick={fromStart}>Começar do início</button>
            </div>
          {/if}
          <Player src={source.masterUrl} thumbs={source.thumbsUrl} poster={detail.title.backdropUrl ?? detail.title.posterUrl} title={detail.title.name} {onready} renew={() => renewSource(() => detail, loadPlayable)}>
            {#snippet layer()}
              {#if endOpen}
                <EndScreen
                  data={upNext ?? noData}
                  secondsLeft={left}
                  pickLabel="Assistir"
                  onpick={watch}
                  onpicktitle={openTitle}
                  onreplay={replay}
                  oncancel={cancelCount}
                  onstartnow={nextId === null ? undefined : () => watch(nextId)}
                  onbrowse={() => void goto('/catalogo')}
                  onclose={closeEnd}
                />
              {/if}
            {/snippet}
          </Player>
        </div>
        <header class="info">
          <div class="heading">
            <a class="back" href={`/titulo/${detail.title.id}`}><Icon name="chevron-left" size={18} />{detail.episode ? 'Episódios e detalhes' : 'Detalhes do título'}</a>
            <h1 id="assistir-titulo">{detail.title.name}</h1>
            {#if detail.episode}
              <p class="episode"><strong>{episodeLabel(detail.episode.seasonNumber, detail.episode.number)}</strong>{#if episodeName}<span>{episodeName}</span>{/if}</p>
            {:else}
              {#if facts}<p class="facts">{facts}</p>{/if}
              {#if detail.title.overview}<p class="overview">{detail.title.overview}</p>{/if}
            {/if}
          </div>
          <!-- durante a tela do fim a contagem pode levar a outra página com o diálogo aberto, e a sala nasceria no último segundo -->
          {#if ready && !endOpen}
            <Button onclick={(e) => openRoom(e.currentTarget as HTMLElement)}>Abrir como sala</Button>
          {/if}
        </header>
        <!-- série: o episódio seguinte logo abaixo, como nos streamings; sem versão pronta, o motivo -->
        {#if upNext?.next}
          {@const n = upNext.next}
          {#if n.ready && n.playableId !== null}
            <a class="next" href={`/assistir/${n.playableId}`}>
              <span class="next-icon" aria-hidden="true"><Icon name="play" size={20} /></span>
              <span class="next-text"><span class="next-label">Próximo episódio</span><span class="next-what">{n.label}{#if n.name?.trim()}{` · ${n.name.trim()}`}{/if}</span></span>
              <Icon name="chevron-right" size={20} />
            </a>
          {:else}
            <p class="next muted">{nextNotice(n)}</p>
          {/if}
        {/if}
      </div>
    </section>
  {:else}
    <section class="page-top page-x">
      <EmptyState illustration="Processando" title="Este vídeo ainda não tem uma versão pronta" text="Assim que a conversão terminar, ele fica disponível aqui." icon="alert">
        <Button href={`/titulo/${detail.title.id}`}>Abrir o título</Button>
      </EmptyState>
    </section>
  {/if}
{/if}

<WatchTogether target={roomTarget} startAt={roomStart} heading="Abrir como sala" onclose={cancelRoom} />

<style>
  .watch {
    padding-top: var(--header-h);
    padding-bottom: 32px;
  }
  .frame {
    position: relative;
    /* vídeo de borda a borda no celular */
    margin-inline: calc(-1 * var(--gutter-start)) calc(-1 * var(--gutter-end));
  }
  .ghost {
    display: grid;
    place-items: center;
    aspect-ratio: 16 / 9;
    background: #000;
  }
  .ghost-info {
    display: grid;
    gap: 10px;
    padding-top: 22px;
  }
  /* canto de cima, longe da barra de posição; o selo e o aviso do player ficam no meio e à direita */
  .resume {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: var(--z-raised);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 4px;
    max-width: calc(100% - 24px);
    padding: 0 4px 0 14px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, #000 78%, transparent);
    color: #fff;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .resume button {
    min-height: var(--tap);
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-pill);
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
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px 16px;
    margin-top: 12px;
  }
  /* abaixo de 280 px o botão desce para a linha de baixo */
  .heading {
    display: grid;
    flex: 1 1 280px;
    gap: 4px;
    justify-items: start;
    min-width: 0;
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
  .facts {
    margin: 0;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .overview {
    display: -webkit-box;
    max-width: 65ch;
    margin: 4px 0 0;
    overflow: hidden;
    color: var(--muted);
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    text-wrap: pretty;
  }
  .next {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 16px;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--text);
    text-decoration: none;
    transition:
      border-color 0.15s var(--ease),
      background-color 0.15s var(--ease);
  }
  a.next:hover {
    border-color: var(--muted);
    background: var(--raised);
  }
  .next.muted {
    color: var(--muted);
  }
  .next-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: var(--tap);
    height: var(--tap);
    border-radius: var(--radius-pill);
    background: var(--accent);
    color: var(--on-accent);
  }
  .next-text {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .next-label {
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .next-what {
    overflow: hidden;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .next > :global(svg:last-child) {
    flex: none;
    color: var(--muted);
  }

  /* celular deitado: a largura sozinha faria o vídeo mais alto que a tela, com os controles fora de vista */
  @media (orientation: landscape) and (max-height: 520px) and (max-width: 899px) {
    .col {
      width: min(100%, calc((100dvh - var(--header-h) - 16px) * 16 / 9));
      margin-inline: auto;
    }
    .frame {
      margin-inline: 0;
    }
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
