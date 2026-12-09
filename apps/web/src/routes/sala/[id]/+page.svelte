<script lang="ts">
  import { canControl, decideCorrection, RoomPassword, type ChatMessage, type Member, type OpenSuggestion, type Room } from '@friend-cine/shared';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import { actorName } from '../../../lib/auth/actor';
  import Player from '../../../lib/player/Player.svelte';
  import Chat from '../../../lib/sala/Chat.svelte';
  import MembersPanel from '../../../lib/sala/MembersPanel.svelte';
  import RoomHeader from '../../../lib/sala/RoomHeader.svelte';
  import { takePlayAfterShare, takeShareOnArrival } from '../../../lib/sala/arrival';
  import { forgetPassword, ownerKeyOf, passwordOf, savePassword } from '../../../lib/sala/owner';
  import { readPasswordFragment } from '../../../lib/sala/password';
  import { createRoomSync, type PlayerAdapter, type RoomSync, type SyncState } from '../../../lib/sala/sync';
  import { connectSocket } from '../../../lib/socket';
  import EndScreen from '../../../lib/a-seguir/EndScreen.svelte';
  import { loadUpNext, secondsLeft, type UpNextData } from '../../../lib/a-seguir/up-next';
  import UpNextPanel from '../../../lib/a-seguir/UpNextPanel.svelte';
  import { trackProgress } from '../../../lib/assistir/track';
  import { pickRoomSource } from '../../../lib/titulo/playable-state';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';
  import Spinner from '../../../lib/ui/Spinner.svelte';

  let { data } = $props();

  const loadPlayable = (id: number) => apiCall('getPlayable', { params: { id } });

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let errorText = $state('');
  let attempt = $state(0);
  let room = $state<Room | null>(null);
  let detail = $state<Awaited<ReturnType<typeof loadPlayable>> | null>(null);

  let sync = $state<RoomSync | null>(null);
  let liveRoom = $state<Room | null>(null); // a sala como a sincronia a vê: muda de vídeo sem a página recarregar
  let switchFailed = $state(false);
  let members = $state<Member[]>([]);
  let messages = $state<ChatMessage[]>([]);
  let meId = $state<string>();
  let syncState = $state<SyncState | null>(null);
  let suggestions = $state<OpenSuggestion[]>([]);
  let upNext = $state<UpNextData | null>(null);
  let playerAdapter: PlayerAdapter | undefined;
  let syncError = $state<{ code: string; message: string } | null>(null);
  // pedido de senha no lugar da sala: texto do aviso, '' pede sem aviso, null não pede
  let askPassword = $state<string | null>(null);
  let typed = $state('');
  let password = $state<string>(); // a senha que vai para a janela de compartilhar
  let sharing = $state(false);
  let playOnClose = $state(false); // sala aberta com startAt: ao fechar a janela de compartilhar da chegada, ela volta a tocar

  let tab = $state<'pessoas' | 'chat' | 'a-seguir'>('chat'); // a partir de 900 px 'pessoas' e 'chat' são a mesma aba
  let panelOpen = $state(false); // só vale na TV
  let closing = $state(false);
  let confirmBusy = $state(false);
  let confirmError = $state('');
  let dialog = $state<HTMLDialogElement>();
  let opener: HTMLElement | null = null;
  let toggle = $state<HTMLButtonElement>();

  const source = $derived(detail ? pickRoomSource(detail.sources) : null);
  // desvio abaixo do limiar do desenho (0,25 s) é sincronia; acima, a biblioteca está acertando o passo
  const syncLevel = $derived(!syncState ? null : syncState.playing && decideCorrection(syncState.drift).action !== 'none' ? 'adjusting' : 'ok');
  const waiting = $derived.by(() => {
    const names = members.filter((m) => syncState?.waitingFor.includes(m.id)).map((m) => m.nickname);
    if (!names.length) return '';
    return `Esperando ${new Intl.ListFormat('pt-BR').format(names)} carregar${names.length > 1 ? 'em' : ''}…`;
  });
  const subtitle = $derived(room ? [room.titleName, room.episodeLabel].filter(Boolean).join(', ') : '');
  const isOwner = $derived(members.some((m) => m.id === meId && m.owner));
  const ownerHere = $derived(members.some((m) => m.owner));
  const locked = $derived(!!syncState && !canControl(syncState, members, meId ?? null));
  const onpick = (playableId: number) => (locked ? sync?.suggest(playableId) : sync?.switchTo(playableId));

  // o que vem a seguir é do vídeo da sala: refeito a cada vídeo novo
  $effect(() => {
    const d = detail;
    untrack(() => (upNext = null));
    if (!d) return;
    let live = true;
    void loadUpNext(d.playable.id, d.title).then((v) => live && (upNext = v));
    return () => {
      live = false;
    };
  });

  // o que se vê na sala conta para o "Continuar" e as barras: cada navegador grava o próprio progresso, como no assistir
  $effect(() => {
    const d = detail;
    const src = source;
    if (!sync || !d || !src) return;
    const a = untrack(() => playerAdapter);
    if (!a) return;
    return trackProgress(a, { titleId: d.title.id, playableId: d.playable.id, duration: src.duration });
  });

  // tela do fim: o "fechei" vale até o fim sumir ou o vídeo mudar
  let endClosed = $state(false);
  let clock = $state(Date.now());
  let panel = $state<UpNextPanel>();
  const finished = $derived(!!syncState?.finished); // booleano: um estado novo com o mesmo valor não reabre a tela
  const noData: UpNextData = { next: null, sequel: null, others: [], similar: [] }; // a tela já abre com as ações; as seções chegam com os dados
  const showEnd = $derived(finished && !endClosed);
  const left = $derived(syncState?.upNext ? secondsLeft(syncState.upNext.at, clock + syncState.offsetMs) : null);
  $effect(() => {
    void finished;
    untrack(() => (endClosed = false));
  });
  $effect(() => {
    if (!syncState?.upNext) return;
    clock = Date.now();
    const timer = setInterval(() => (clock = Date.now()), 250);
    return () => clearInterval(timer);
  });
  async function browseFromEnd(act: (p: UpNextPanel) => void) {
    tab = 'a-seguir';
    panelOpen = true;
    await tick();
    if (panel) act(panel);
    endClosed = true; // o painel é o destino: em tela estreita ele fica abaixo do vídeo e vem para a vista
    document.getElementById('painel')?.scrollIntoView({ block: 'start' });
  }
  const focusPlayer = () => document.querySelector<HTMLElement>('[aria-label="Player de vídeo"]')?.focus();
  async function closeEnd() {
    endClosed = true;
    await tick();
    focusPlayer();
  }
  // "Assistir de novo", "Começar agora" e as sugestões: a tela some quando o servidor responde, e o foco que estava nela vai para o player
  let refocusPlayer = false;
  const fromEnd = (act: () => void) => () => {
    refocusPlayer = true;
    act();
  };
  $effect(() => {
    if (showEnd || !refocusPlayer) return;
    refocusPlayer = false;
    // marca que sobrou (ação recusada ou sugestão): quem já está digitando em outro campo não perde o foco
    if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
    void tick().then(focusPlayer);
  });

  $effect(() => {
    const id = data.id;
    void attempt;
    untrack(() => load(id));
  });
  let seq = 0;
  async function load(id: string) {
    const mine = ++seq;
    status = 'loading';
    room = detail = null;
    // a sala anterior sai por inteiro: o efeito da sincronia destrói a conexão quando sync vira nulo
    sync = null;
    liveRoom = null;
    switchFailed = false;
    members = [];
    messages = [];
    meId = undefined;
    syncState = null;
    suggestions = [];
    playerAdapter = undefined;
    waitingNickname = false;
    syncError = null;
    askPassword = null;
    typed = '';
    playOnClose = false;
    // convite com #senha=: a senha fica nesta aba e o fragmento sai da barra (válido ou não)
    const fromLink = readPasswordFragment(location.hash);
    if (fromLink) savePassword(id, fromLink, 'tab');
    // replaceState() está obsoleto no SvelteKit 3.5: esta é a forma que ele indica no lugar
    if (new URLSearchParams(location.hash.slice(1)).has('senha')) void goto(location.pathname + location.search, { state: page.state, shallow: true, replace: true });
    password = undefined;
    try {
      const r = await apiCall('getRoom', { params: { id } });
      const d = await loadPlayable(r.playableId);
      if (mine !== seq) return;
      room = r;
      detail = d;
      if (!r.hasPassword) forgetPassword(id); // sala aberta: senha guardada veio de um #senha= forjado
      password = passwordOf(id);
      if (r.hasPassword && !ownerKeyOf(id) && !passwordOf(id)) askPassword = '';
      sharing = takeShareOnArrival(id);
      // a marca é consumida na chegada (recarregar não repete o play) e só vale com a janela aberta por ela
      playOnClose = takePlayAfterShare(id) && sharing;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      if (e instanceof ApiClientError && e.code === 'NOT_FOUND') {
        forgetPassword(id);
        status = 'missing';
      } else {
        errorText = e instanceof ApiClientError ? e.message : 'Algo deu errado';
        status = 'error';
      }
    }
  }

  // a sala trocou de vídeo: o cabeçalho muda já, a fonte do player só quando o vídeo novo chega (o player não desmonta)
  async function switchVideo(next: Room) {
    const mine = ++seq;
    room = next;
    switchFailed = false;
    try {
      const d = await loadPlayable(next.playableId);
      if (mine === seq) detail = d;
    } catch {
      if (mine === seq) switchFailed = true;
    }
  }
  $effect(() => {
    const next = liveRoom;
    if (!next) return;
    untrack(() => {
      if (room && next.playableId !== room.playableId) void switchVideo(next);
    });
  });

  // quem chega pelo convite ainda não tem apelido: o player fica pronto atrás da janela do apelido, e o servidor recusaria
  // o join sem ele ("Pedido inválido"); a entrada espera o apelido e acontece sozinha quando ele chega
  let waitingNickname = $state(false);
  $effect(() => {
    if (!waitingNickname || !$actorName) return;
    waitingNickname = false;
    untrack(() => playerAdapter && onready(playerAdapter));
  });

  function onready(adapter: PlayerAdapter) {
    if (!room) return;
    sync?.destroy();
    playerAdapter = adapter;
    if (!$actorName) return void (waitingNickname = true);
    password = room.hasPassword ? passwordOf(room.id) : undefined;
    sync = createRoomSync({ socket: connectSocket('/rooms'), roomId: room.id, nickname: $actorName, player: adapter, ownerKey: ownerKeyOf(room.id), password });
  }
  // cada store da sincronia vira estado local; ao sair da sala (ou trocar de sala) os ouvintes caem
  $effect(() => {
    const s = sync;
    if (!s) return;
    const offs = [
      s.members.subscribe((v) => (members = v)),
      s.chat.subscribe((v) => (messages = v)),
      s.room.subscribe((v) => (liveRoom = v)),
      s.me.subscribe((v) => (meId = v?.id)),
      s.error.subscribe((v) => (syncError = v)),
      s.state.subscribe((v) => (syncState = v)),
      s.suggestions.subscribe((v) => (suggestions = v)),
    ];
    return () => {
      offs.forEach((off) => off());
      s.destroy();
    };
  });
  // janela de compartilhar fechada (Fechar e Esc dão no mesmo): a sala aberta com startAt volta a tocar, uma vez. Se a janela fecha antes de o
  // player ficar pronto, espera a sincronia existir e a pessoa estar na sala (antes disso a biblioteca real recusaria o play)
  $effect(() => {
    if (sharing || !playOnClose || !sync || !meId) return;
    playOnClose = false;
    sync.play();
  });
  // a sala acabou: avisa em /salas
  $effect(() => {
    if (syncError?.code === 'ROOM_CLOSED') {
      if (room) forgetPassword(room.id);
      const m = syncError.message.toLowerCase();
      void goto(`/salas?aviso=${m.includes('apagado') ? 'apagado' : m.includes('vazia') ? 'vazia' : 'encerrada'}`);
    } else if (syncError?.code === 'ROOM_NOT_FOUND') {
      if (room) forgetPassword(room.id);
      status = 'missing';
    } else if (syncError && room && ['PASSWORD_REQUIRED', 'PASSWORD_WRONG', 'PASSWORD_LOCKED'].includes(syncError.code)) {
      // a sincronia refaz o join com a mesma senha a cada reconexão: destruí-la evita gastar as tentativas em laço
      if (syncError.code === 'PASSWORD_LOCKED') {
        // o bloqueio é do endereço e a senha pode estar certa: guarda e pré-preenche; o pedido só sai ao enviar
        typed = passwordOf(room.id) ?? '';
      } else {
        forgetPassword(room.id);
        password = undefined;
      }
      askPassword = syncError.message;
      sync = null;
      syncError = null;
    }
  });

  // o autofocus não vale quando o pedido aparece depois do getRoom (o afterNavigate do layout leva o foco a #conteudo)
  let passInput = $state<HTMLInputElement>();
  $effect(() => {
    if (askPassword === null || !passInput) return;
    void tick().then(() => {
      if (!document.querySelector('dialog[open]')) passInput?.focus();
    });
  });

  function submitPassword(e: SubmitEvent) {
    e.preventDefault();
    if (!room) return;
    if (!RoomPassword.safeParse(typed).success) {
      askPassword = 'A senha tem 6 números.';
      passInput?.focus(); // o mesmo aviso repetido não reroda o efeito de foco
      return;
    }
    savePassword(room.id, typed, 'tab');
    typed = '';
    askPassword = null; // o player monta e o onready entra com a senha
  }

  async function openConfirm() {
    opener = document.activeElement as HTMLElement | null;
    confirmError = '';
    closing = true;
    await tick();
    dialog?.showModal();
  }
  async function dismiss() {
    dialog?.close();
    closing = false;
    await tick();
    opener?.focus();
  }
  async function closeRoom() {
    if (!room) return;
    confirmBusy = true;
    try {
      const ownerKey = ownerKeyOf(room.id);
      await apiCall('closeRoom', { params: { id: room.id }, ...(ownerKey && { body: { ownerKey } }) });
      forgetPassword(room.id);
      await goto('/salas?aviso=encerrada');
    } catch (e) {
      confirmError = e instanceof ApiClientError ? e.message : 'Não foi possível encerrar a sala.';
      confirmBusy = false;
    }
  }
  // TV: Voltar/Escape com o painel aberto recolhe e devolve o foco ao botão
  async function closePanel() {
    panelOpen = false;
    await tick();
    toggle?.focus();
  }
  const onpanelkey = (e: KeyboardEvent) => {
    if (!panelOpen || !['Escape', 'BrowserBack', 'GoBack'].includes(e.key)) return;
    e.preventDefault();
    void closePanel();
  };
  $effect(() => {
    dialog?.addEventListener('nav:close', dismiss);
    return () => dialog?.removeEventListener('nav:close', dismiss);
  });

  // celular em pé: a sala ocupa a parte visível da tela; com o teclado aberto ela acompanha a janela visual, e o vídeo não sai do topo
  let view = $state<{ h: number; top: number; keyboard: boolean } | null>(null);
  $effect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      // a barra de endereço muda a altura em ~60 px; o teclado tira bem mais
      frame = requestAnimationFrame(() => (view = { h: vv.height, top: vv.offsetTop, keyboard: innerHeight - vv.height > 120 }));
    };
    measure();
    vv.addEventListener('resize', measure);
    vv.addEventListener('scroll', measure);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', measure);
      vv.removeEventListener('scroll', measure);
    };
  });
</script>

<svelte:head><title>{room ? `${room.name} | Friend Cine` : 'Sala | Friend Cine'}</title></svelte:head>

{#if status === 'loading'}
  <!-- a forma da sala já no carregando: o vídeo e o painel entram no lugar sem a página pular -->
  <section class="sala page-x" aria-busy="true">
    <div class="main">
      <div class="frame"><div class="ghost"><Spinner label="Entrando na sala" /></div></div>
      <div class="ghost-head" aria-hidden="true"><Skeleton width="min(60%, 320px)" height="28px" /><Skeleton width="min(40%, 220px)" height="18px" /></div>
    </div>
    <div class="side" aria-hidden="true"></div>
  </section>
{:else if status === 'missing'}
  <section class="page-top page-x">
    <EmptyState title="Sala não encontrada" text="Ela pode ter sido encerrada ou o link está incorreto." icon="rooms">
      <Button variant="primary" href="/salas">Ver salas abertas</Button>
    </EmptyState>
  </section>
{:else if status === 'error'}
  <section class="page-top page-x"><ErrorState message={errorText} onretry={() => attempt++} /></section>
{:else if room && askPassword !== null}
  <section class="page-top page-x">
    <form class="ask" onsubmit={submitPassword} novalidate>
      <h1>Esta sala tem senha</h1>
      <p class="what">{room.name}</p>
      <label for="sala-pass">Senha</label>
      <!-- svelte-ignore a11y_autofocus -->
      <input id="sala-pass" bind:this={passInput} bind:value={typed} inputmode="numeric" maxlength="6" autocomplete="off" autofocus aria-invalid={askPassword ? 'true' : undefined} aria-describedby={askPassword ? 'sala-pass-error' : undefined} />
      {#if askPassword}<p id="sala-pass-error" class="bad" role="alert">{askPassword}</p>{/if}
      <div class="actions">
        <Button variant="ghost" href="/salas">Ver salas abertas</Button>
        <Button type="submit" variant="primary">Entrar</Button>
      </div>
    </form>
  </section>
{:else if room && detail}
  <section class="sala page-x" class:open={panelOpen} class:keyboard={view?.keyboard} style:--vv-h={view ? `${view.h}px` : null} style:--vv-top={view ? `${view.top}px` : null}>
    <div class="main">
      {#if syncError}
        <div class="band" role="alert">
          <p>{syncError.message}</p>
          <!-- o play precisa nascer do clique, senão o navegador bloqueia de novo -->
          {#if syncError.code === 'AUTOPLAY_BLOCKED'}<Button variant="primary" icon="play" onclick={() => void playerAdapter?.play()}>Tocar</Button>{/if}
        </div>
      {/if}
      {#if switchFailed}
        <div class="band" role="alert">
          <p>Não foi possível abrir o vídeo novo da sala.</p>
          <Button icon="refresh" onclick={() => room && void switchVideo(room)}>Tentar de novo</Button>
        </div>
      {/if}
      {#if source}
        <div class="frame">
          <Player src={source.masterUrl} thumbs={source.thumbsUrl} poster={detail.title.backdropUrl ?? detail.title.posterUrl} title={room.titleName} notice={waiting} {onready}>
            {#snippet layer()}
              {#if showEnd}
                <EndScreen
                  data={upNext ?? noData}
                  secondsLeft={left}
                  suggestions={suggestions.filter((s) => s.playableId !== room?.playableId)}
                  pickLabel={locked ? 'Sugerir' : 'Começar'}
                  canStart={!locked}
                  onpick={(id) => fromEnd(() => onpick(id))()}
                  onpicktitle={(t) => {
                    if (t.kind !== 'series') refocusPlayer = true; // filme: começa ou sugere, e a tela some; série: o destino é a lista de episódios no painel
                    void browseFromEnd((p) => p.openTitle(t));
                  }}
                  onreplay={locked || !room ? undefined : fromEnd(() => sync?.switchTo(room!.playableId))}
                  oncancel={locked ? undefined : () => sync?.cancelUpNext()}
                  onstartnow={locked || !syncState?.upNext ? undefined : fromEnd(() => sync?.switchTo(syncState!.upNext!.playableId))}
                  onbrowse={() => browseFromEnd((p) => p.focusSearch())}
                  onclose={closeEnd}
                />
              {/if}
            {/snippet}
          </Player>
        </div>
      {:else}
        <EmptyState title="Este vídeo ainda não tem uma versão pronta" text="Assim que a conversão terminar, entre de novo na sala." icon="alert">
          <Button href={`/titulo/${detail.title.id}`}>Abrir o título</Button>
        </EmptyState>
      {/if}
      <RoomHeader
        roomId={room.id}
        {password}
        name={room.name}
        {subtitle}
        sync={syncLevel}
        owner={isOwner}
        controlsOpen={syncState?.controlsOpen ?? true}
        {locked}
        bind:sharing
        canClose={isOwner || (!ownerHere && !room.hasPassword)}
        oncontrols={(open) => sync?.setControls(open)}
        onleave={() => goto('/')}
        onclose={openConfirm}
      />
      <button class="toggle" type="button" bind:this={toggle} aria-expanded={panelOpen} aria-controls="painel" onclick={() => (panelOpen = !panelOpen)}>
        {panelOpen ? 'Fechar o painel' : 'Pessoas, chat e a seguir'}
      </button>
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <aside id="painel" class="side" class:away={tab === 'a-seguir'} aria-label="Painel da sala" onkeydown={onpanelkey}>
      <div class="tabs" role="tablist" aria-label="Abas do painel">
        <button class="t-both" role="tab" id="t-ambos" aria-selected={tab !== 'a-seguir'} aria-controls="p-pessoas p-chat" type="button" onclick={() => (tab = 'chat')}>Pessoas e chat</button>
        <button class="t-one" role="tab" id="t-pessoas" aria-selected={tab === 'pessoas'} aria-controls="p-pessoas" type="button" onclick={() => (tab = 'pessoas')}>Pessoas ({members.length})</button>
        <button class="t-one" role="tab" id="t-chat" aria-selected={tab === 'chat'} aria-controls="p-chat" type="button" onclick={() => (tab = 'chat')}>Chat</button>
        <button role="tab" id="t-a-seguir" aria-selected={tab === 'a-seguir'} aria-controls="p-a-seguir" type="button" onclick={() => (tab = 'a-seguir')}>A seguir</button>
      </div>
      <div class="panel people" id="p-pessoas" role="tabpanel" aria-labelledby="t-pessoas" hidden={tab !== 'pessoas'}>
        <h2>Quem está aqui</h2>
        <MembersPanel {members} {meId} />
      </div>
      <div class="panel talk" id="p-chat" role="tabpanel" aria-labelledby="t-chat" hidden={tab !== 'chat'}>
        <h2>Chat</h2>
        <Chat {messages} {meId} disabled={!sync} canStart={!locked} onsend={(t) => sync?.sendChat(t)} onstart={(id) => sync?.switchTo(id)} />
      </div>
      <div class="panel seguir" id="p-a-seguir" role="tabpanel" aria-labelledby="t-a-seguir" hidden={tab !== 'a-seguir'}>
        <h2>A seguir</h2>
        <UpNextPanel bind:this={panel} data={upNext} {suggestions} canStart={!locked} currentPlayableId={room.playableId} {onpick} />
      </div>
    </aside>
  </section>
{/if}

{#if closing}
  <dialog bind:this={dialog} aria-labelledby="enc-title" data-nav-layer oncancel={(e) => (e.preventDefault(), dismiss())}>
    <h2 id="enc-title">Encerrar a sala?</h2>
    <p>Todo mundo que está assistindo sai da sala. Isso não pode ser desfeito.</p>
    {#if confirmError}<p class="bad" role="alert">{confirmError}</p>{/if}
    <div class="actions">
      <Button variant="ghost" onclick={dismiss}>Cancelar</Button>
      <Button variant="primary" loading={confirmBusy} onclick={closeRoom}>Encerrar sala</Button>
    </div>
  </dialog>
{/if}

<style>
  .sala {
    display: grid;
    gap: 16px;
    padding-top: var(--header-h);
    padding-bottom: 24px;
  }
  .main {
    display: grid;
    align-content: start;
    min-width: 0;
  }
  .frame {
    /* vídeo de borda a borda no celular */
    margin-inline: calc(-1 * var(--gutter-start)) calc(-1 * var(--gutter-end));
  }
  /* carregando: a moldura do vídeo e o nome no lugar onde vão entrar */
  .ghost {
    display: grid;
    place-items: center;
    aspect-ratio: 16 / 9;
    background: #000;
  }
  .ghost-head {
    display: grid;
    gap: 8px;
    padding: 16px 0 8px;
  }
  .band {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    margin: 8px 0;
    padding: 10px 14px;
    border-radius: var(--radius);
    border: 1px solid color-mix(in srgb, var(--bad) 40%, var(--line));
    background: color-mix(in srgb, var(--bad) 14%, var(--surface));
  }
  .toggle {
    display: none;
  }
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    overflow: hidden;
    scroll-margin-top: calc(var(--header-h) + 8px);
  }
  .tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border-bottom: 1px solid var(--line);
  }
  .tabs button {
    min-height: var(--tap);
    border: 0;
    border-bottom: 3px solid transparent;
    background: none;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  .tabs button[aria-selected='true'] {
    border-bottom-color: var(--accent);
    color: var(--text);
  }
  .panel {
    flex: 1;
    min-height: 0;
    padding: 12px 14px 14px;
  }
  .panel[hidden] {
    display: none;
  }
  .t-both {
    display: none;
  }
  .seguir {
    display: flex;
    flex-direction: column;
    flex: 0 0 min(60dvh, 520px);
  }
  .seguir[hidden] {
    display: none;
  }
  .seguir h2 {
    display: none; /* a aba já diz qual painel é */
  }
  .panel h2 {
    margin-bottom: 8px;
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 600;
  }
  .talk {
    display: flex;
    flex-direction: column;
    flex: 0 0 min(42dvh, 420px);
  }
  .talk :global(.chat) {
    flex: 1;
  }
  dialog {
    width: min(440px, calc(100vw - 32px));
    padding: 28px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-modal);
  }
  dialog::backdrop {
    background: rgb(5 8 14 / 0.72);
    backdrop-filter: blur(6px);
  }
  dialog h2 {
    font-size: var(--text-2xl);
    font-weight: 800;
  }
  dialog p {
    margin: 8px 0 0;
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  /* pedido de senha: mesmo cartão do diálogo "Assistir junto" */
  .ask {
    display: grid;
    gap: 8px;
    width: min(440px, 100%);
    margin: 0 auto;
    padding: 28px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .ask h1 {
    font-size: var(--text-2xl);
    font-weight: 800;
  }
  .ask .what {
    margin-bottom: 12px;
    color: var(--muted);
  }
  .ask label {
    font-weight: 600;
  }
  .ask input {
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  .ask input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .ask input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .ask .bad {
    font-size: var(--text-sm);
  }
  .ask .actions {
    margin-top: 16px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 20px;
  }

  @media (max-width: 899px) {
    .panel h2 {
      display: none; /* a aba já diz qual painel é */
    }
  }
  /* celular em pé: a sala é uma tela só, como nos apps de streaming. O vídeo fica no topo, as abas preenchem o resto e o campo
     de mensagem fica preso embaixo; com o teclado aberto a sala acompanha a janela visual (--vv-*) e o nome some para dar lugar ao chat */
  @media (max-width: 899px) and (orientation: portrait) {
    .sala {
      display: flex;
      flex-direction: column;
      gap: 0;
      min-height: var(--vv-h, 100dvh);
      padding-bottom: calc(8px + var(--safe-bottom));
    }
    .main {
      display: contents; /* o vídeo gruda em relação à sala inteira, não só ao bloco de cima */
    }
    .frame {
      position: sticky;
      top: var(--safe-top);
      z-index: var(--z-raised);
      flex: none;
    }
    .side {
      flex: 1 1 0;
      min-height: 240px;
      margin-top: 8px;
      scroll-margin-top: 0;
    }
    .talk,
    .seguir {
      flex: 1 1 auto;
    }
    .keyboard {
      position: fixed;
      inset: var(--vv-top, 0px) 0 auto;
      z-index: var(--z-header);
      height: var(--vv-h, 100dvh);
      min-height: 0;
      padding-top: 0;
      background: var(--bg);
    }
    .keyboard .frame {
      top: 0;
    }
    .keyboard .side {
      min-height: 0;
    }
    .keyboard :global(.room-head) {
      display: none;
    }
  }
  @media (min-width: 900px) {
    /* player à esquerda, painel à direita; duas abas: pessoas e chat empilhados, e A seguir */
    .sala {
      grid-template-columns: minmax(0, 1fr) 360px;
      height: 100dvh;
      padding-bottom: 16px;
    }
    .frame {
      /* o vídeo cabe na altura sem cortar os controles */
      width: min(100%, calc((100dvh - var(--header-h) - 110px) * 16 / 9));
      margin-inline: 0;
    }
    .tabs {
      grid-template-columns: 1fr 1fr;
    }
    .t-both {
      display: block;
    }
    .t-one {
      display: none;
    }
    .side {
      display: grid;
      grid-template-rows: auto auto minmax(0, 1fr);
    }
    .people[hidden],
    .talk[hidden] {
      display: block;
    }
    .away .people,
    .away .talk {
      display: none;
    }
    .seguir {
      grid-row: 2 / 4;
      min-height: 0;
    }
    .talk {
      border-top: 1px solid var(--line);
    }
    .people {
      max-height: 40dvh;
      overflow-y: auto;
    }
  }
  /* TV: o painel recolhe e abre por botão */
  :global(:root[data-tv]) .sala {
    grid-template-columns: minmax(0, 1fr);
  }
  :global(:root[data-tv]) .frame {
    width: min(100%, calc((100dvh - var(--header-h) - 190px) * 16 / 9));
  }
  :global(:root[data-tv]) .side {
    display: none;
  }
  :global(:root[data-tv]) .open {
    grid-template-columns: minmax(0, 1fr) 440px;
  }
  :global(:root[data-tv]) .open .side {
    display: grid;
  }
  :global(:root[data-tv]) .toggle {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    min-height: var(--tap);
    margin-top: 12px;
    padding: 0 20px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--text);
    font-weight: 600;
    cursor: pointer;
  }
</style>
