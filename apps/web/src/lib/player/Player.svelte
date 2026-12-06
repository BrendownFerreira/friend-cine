<script lang="ts">
  import Hls from 'hls.js';
  import { untrack } from 'svelte';
  import Button from '../ui/Button.svelte';
  import Icon, { type IconName } from '../ui/Icon.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { decideLevel } from './abr';
  import { createPlayerAdapter } from './adapter';
  import { castTo, initCast } from './cast';
  import { cueAt, parseThumbsVtt, type ThumbCue } from './thumbs';
  import type { PlayerAdapter } from '../sala/sync';

  type Props = {
    src: string;
    thumbs?: string | null;
    poster?: string | null;
    title?: string;
    adapter?: PlayerAdapter;
    onready?: (adapter: PlayerAdapter) => void;
  };
  let { src, thumbs = null, poster = null, title = '', adapter = $bindable(), onready }: Props = $props();

  type Menu = 'audio' | 'subs' | 'quality';
  const HIDE_MS = 3000;

  let root = $state<HTMLDivElement>();
  let video = $state<HTMLVideoElement>();
  let bar = $state<HTMLDivElement>();

  let status = $state<'loading' | 'ready' | 'reconnecting' | 'error'>('loading');
  let attempt = $state(0);
  let paused = $state(true);
  let buffering = $state(false);
  let time = $state(0);
  let duration = $state(0);
  let bufferedEnd = $state(0);
  let volume = $state(1);
  let muted = $state(false);
  let fullscreen = $state(false);
  let visible = $state(true);
  let overControls = false;
  let menu = $state<Menu | null>(null);
  let toastText = $state('');
  let castAvail = $state(false);

  let levels = $state<{ height: number; bitrate: number }[]>([]);
  let playingLevel = $state(-1);
  let pinned = $state<number | null>(null);
  let audioTracks = $state<string[]>([]);
  let audioIdx = $state(-1);
  let subTracks = $state<string[]>([]);
  let subIdx = $state(-1);

  let cues = $state<ThumbCue[]>([]);
  let scrub = $state<number | null>(null);
  let hover = $state<{ x: number; t: number } | null>(null);
  let dragging = false;

  let hls: Hls | null = null;
  let topLevel = -1;
  let target = -1;
  let stalled = false;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const finite = (n: number) => (Number.isFinite(n) ? n : 0);
  const fmt = (s: number) => {
    const t = Math.floor(finite(s));
    const h = Math.floor(t / 3600);
    const mm = String(Math.floor((t % 3600) / 60)).padStart(h ? 2 : 1, '0');
    const ss = String(t % 60).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  // TV e telas de toque: as setas ↑/↓ navegam entre os controles em vez de mexer no volume
  const remoteMode = () => matchMedia('(hover: none)').matches || document.documentElement.hasAttribute('data-tv');

  const levelName = (i: number) => (levels[i] ? `${levels[i].height}p` : '');
  const autoLabel = $derived(pinned === null && levels[playingLevel] ? `Auto (${levelName(playingLevel)})` : 'Auto');
  const shown = $derived(scrub ?? time);

  // ---- carregamento e hls ----
  const bufferAhead = () => {
    if (!video) return 0;
    const b = video.buffered;
    for (let i = 0; i < b.length; i++) if (video.currentTime >= b.start(i) - 0.1 && video.currentTime <= b.end(i)) return b.end(i) - video.currentTime;
    return 0;
  };

  function evaluate() {
    if (!hls || pinned !== null) return;
    const next = decideLevel({ levels, current: target, bufferAhead: bufferAhead(), waiting: stalled, pinned });
    if (next !== target) {
      target = next;
      hls.nextLevel = next; // sem descarregar o buffer
    }
  }

  function load(url: string, el: HTMLVideoElement) {
    status = 'loading';
    levels = [];
    audioTracks = subTracks = [];
    pinned = null;
    playingLevel = -1;
    if (!Hls.isSupported()) {
      // Safari/iOS sem MSE: HLS nativo, sem menus de qualidade/áudio
      el.src = url;
      return () => el.removeAttribute('src');
    }
    const h = new Hls({ capLevelToPlayerSize: false, maxBufferLength: 60, autoStartLoad: false });
    hls = h;
    let retries = 0;
    h.on(Hls.Events.MANIFEST_PARSED, (_e, d) => {
      levels = d.levels.map((l) => ({ height: l.height, bitrate: l.bitrate }));
      topLevel = levels.reduce((best, l, i) => (l.height > levels[best]!.height || (l.height === levels[best]!.height && l.bitrate > levels[best]!.bitrate) ? i : best), 0);
      target = topLevel;
      h.startLevel = topLevel;
      h.nextLevel = topLevel; // modo manual: o "Auto" é o decideLevel, não o do hls.js
      h.startLoad();
      status = 'ready';
      onready?.(adapter!);
    });
    h.on(Hls.Events.LEVEL_SWITCHED, (_e, d) => (playingLevel = d.level));
    h.on(Hls.Events.FRAG_BUFFERED, () => {
      retries = 0;
      if (status === 'reconnecting') status = 'ready';
      evaluate();
    });
    h.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, d) => {
      audioTracks = d.audioTracks.map((t) => t.name);
      audioIdx = h.audioTrack;
    });
    h.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_e, d) => (audioIdx = d.id));
    h.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_e, d) => {
      subTracks = d.subtitleTracks.map((t) => t.name);
      h.subtitleDisplay = true;
      h.subtitleTrack = -1;
      subIdx = -1;
    });
    h.on(Hls.Events.ERROR, (_e, d) => {
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (!d.fatal) status = 'reconnecting';
        else if (++retries <= 5) {
          status = 'reconnecting';
          setTimeout(() => hls === h && h.startLoad(), 1000 * retries);
        } else status = 'error';
      } else if (d.fatal) {
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && ++retries <= 2) h.recoverMediaError();
        else status = 'error';
      }
    });
    h.attachMedia(el);
    h.loadSource(url);
    return () => {
      h.destroy();
      if (hls === h) hls = null;
    };
  }

  $effect(() => {
    if (!video) return;
    void attempt;
    const url = src;
    const el = video;
    return untrack(() => load(url, el));
  });

  $effect(() => {
    if (!video) return;
    const a = createPlayerAdapter(video);
    adapter = a;
    return () => (adapter = undefined);
  });

  $effect(() => {
    const url = thumbs;
    cues = [];
    if (!url) return;
    let alive = true;
    fetch(url)
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => alive && (cues = parseThumbsVtt(t, url)))
      .catch(() => {});
    return () => (alive = false);
  });

  $effect(() => initCast((ok) => (castAvail = ok)));

  $effect(() => {
    const onFs = () => (fullscreen = document.fullscreenElement === root);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      clearTimeout(hideTimer);
      clearTimeout(toastTimer);
    };
  });

  // Escape/Voltar: a navegação global manda "nav:close" para o menu aberto
  $effect(() => {
    const close = () => closeMenu();
    root?.addEventListener('nav:close', close);
    return () => root?.removeEventListener('nav:close', close);
  });

  // ---- controles que somem ----
  function wake() {
    visible = true;
    clearTimeout(hideTimer);
    if (!paused && !menu && !overControls) hideTimer = setTimeout(hide, HIDE_MS);
  }
  function hide() {
    if (paused || menu || overControls) return;
    visible = false;
    if (root?.querySelector('.controls')?.contains(document.activeElement)) root.focus({ preventScroll: true });
  }
  function say(text: string) {
    toastText = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastText = ''), 900);
  }

  // ---- ações ----
  const toggle = () => (video?.paused ? video.play().catch(() => {}) : video?.pause());
  function skip(d: number) {
    if (!video) return;
    video.currentTime = clamp(video.currentTime + d, 0, finite(video.duration) || Infinity);
    say(`${d > 0 ? '+' : '-'}${Math.abs(d)} s`);
  }
  function setVolume(v: number) {
    if (!video) return;
    video.volume = clamp(v, 0, 1);
    if (v > 0) video.muted = false;
    say(`Volume ${Math.round(video.volume * 100)}%`);
  }
  const toggleMute = () => video && (video.muted = !video.muted);
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (root?.requestFullscreen) void root.requestFullscreen().catch(() => {});
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }
  function toggleSubs() {
    if (!hls || !subTracks.length) return;
    selectSub(subIdx === -1 ? 0 : -1);
    say(subIdx === -1 ? 'Legenda desligada' : `Legenda: ${subTracks[subIdx]}`);
  }
  function selectSub(i: number) {
    if (hls) hls.subtitleTrack = subIdx = i;
  }
  function selectAudio(i: number) {
    if (hls) hls.audioTrack = i;
  }
  function selectQuality(i: number | null) {
    if (!hls) return;
    pinned = i;
    target = i ?? topLevel;
    hls.currentLevel = target; // escolha da pessoa: vale na hora
    if (i === null) hls.nextLevel = target;
  }
  function pick(fn: () => void, opener: HTMLElement | null) {
    fn();
    closeMenu(opener);
  }

  // ---- menus ----
  let opener: HTMLElement | null = null;
  function openMenu(m: Menu, e: MouseEvent) {
    if (menu === m) return closeMenu();
    opener = e.currentTarget as HTMLElement;
    menu = m;
    wake();
    queueMicrotask(() => root?.querySelector<HTMLElement>('[role="menu"] [aria-checked="true"]')?.focus());
  }
  function closeMenu(to: HTMLElement | null = opener) {
    if (!menu) return;
    const inside = root?.querySelector('[role="menu"]')?.contains(document.activeElement);
    menu = null;
    if (inside) to?.focus();
    wake();
  }

  // ---- barra de posição ----
  function atX(e: PointerEvent) {
    const r = bar!.getBoundingClientRect();
    const x = clamp(e.clientX - r.left, 0, r.width);
    return { x, t: (x / r.width) * finite(duration) };
  }
  function barDown(e: PointerEvent) {
    dragging = true;
    bar!.setPointerCapture(e.pointerId);
    const p = atX(e);
    scrub = p.t;
    hover = p;
  }
  function barMove(e: PointerEvent) {
    const p = atX(e);
    hover = p;
    if (dragging) scrub = p.t;
  }
  function barUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    if (video) video.currentTime = atX(e).t;
    scrub = null;
    if (e.pointerType !== 'mouse') hover = null;
  }

  // ---- teclado ----
  const buttons = () => [...(root?.querySelectorAll<HTMLElement>('.row button:not(:disabled)') ?? [])];
  function menuKey(e: KeyboardEvent) {
    const items = [...(root?.querySelectorAll<HTMLElement>('[role="menu"] button') ?? [])];
    const i = items.indexOf(e.target as HTMLElement);
    if (e.key === 'ArrowDown') items[Math.min(items.length - 1, i + 1)]?.focus();
    else if (e.key === 'ArrowUp') items[Math.max(0, i - 1)]?.focus();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') closeMenu();
    else return;
    e.preventDefault();
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest('[role="menu"]')) return menuKey(e);
    const wasVisible = visible;
    wake();
    const k = e.key;
    const onButton = t.matches('button');
    const onBar = t === bar;
    if (t.matches('input')) return; // o volume usa as setas dele

    if (k === ' ' || k === 'Enter') {
      if (onButton) return;
      e.preventDefault();
      return void toggle();
    }
    const arrow = k.startsWith('Arrow');
    const remote = remoteMode();
    if (arrow && wasVisible && remote) {
      // setas navegam entre os controles: barra em cima, botões embaixo
      const list = buttons();
      const i = list.indexOf(t);
      const to =
        onButton && k === 'ArrowLeft' ? list[Math.max(0, i - 1)]
        : onButton && k === 'ArrowRight' ? list[Math.min(list.length - 1, i + 1)]
        : onButton && k === 'ArrowUp' ? bar
        : onBar && k === 'ArrowDown' ? list[0]
        : !onButton && !onBar && k === 'ArrowDown' ? bar
        : null;
      if (to) {
        e.preventDefault();
        return to.focus();
      }
    }
    if (arrow && !remote && onButton && wasVisible && t.matches(':focus-visible') && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      const list = buttons();
      list[clamp(list.indexOf(t) + (k === 'ArrowLeft' ? -1 : 1), 0, list.length - 1)]?.focus();
      return e.preventDefault();
    }
    const key = k.length === 1 ? k.toLowerCase() : k;
    const act: Record<string, () => void> = {
      k: toggle,
      j: () => skip(-10),
      l: () => skip(10),
      m: toggleMute,
      f: toggleFullscreen,
      c: toggleSubs,
      ArrowLeft: () => skip(-5),
      ArrowRight: () => skip(5),
      ArrowUp: () => !remote && setVolume((video?.volume ?? 0) + 0.1),
      ArrowDown: () => !remote && setVolume((video?.volume ?? 0) - 0.1),
    };
    if (!act[key]) return;
    e.preventDefault();
    act[key]();
  }

  // ---- toque e mouse no vídeo ----
  let lastTap = { at: 0, side: 0 };
  let pointerType = 'mouse';
  let tapTimer: ReturnType<typeof setTimeout> | undefined;
  function surfaceUp(e: PointerEvent) {
    pointerType = e.pointerType;
    if (e.pointerType === 'mouse') {
      if (e.button === 0) toggle();
      return;
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    const side = f < 0.35 ? -1 : f > 0.65 ? 1 : 0;
    clearTimeout(tapTimer);
    if (side && lastTap.side === side && e.timeStamp - lastTap.at < 320) {
      lastTap = { at: 0, side: 0 };
      skip(side * 10);
      wake();
      return;
    }
    lastTap = { at: e.timeStamp, side };
    tapTimer = setTimeout(() => (visible && !paused ? hide2() : wake()), 320);
  }
  // toque esconde os controles de uma vez (hide() respeita pausa e menu)
  function hide2() {
    clearTimeout(hideTimer);
    visible = false;
  }

  const cue = $derived(hover ? cueAt(cues, hover.t) : undefined);
  const barWidth = $derived(bar?.clientWidth ?? 0);
  const pct = (n: number) => (duration ? `${clamp((n / duration) * 100, 0, 100)}%` : '0%');
</script>

{#snippet item(label: string, checked: boolean, fn: () => void)}
  <button type="button" role="menuitemradio" aria-checked={checked} onclick={() => pick(fn, opener)}>
    <span class="tick">{#if checked}<Icon name="check" size={18} />{/if}</span>{label}
  </button>
{/snippet}

{#snippet ctl(icon: IconName, label: string, fn: (e: MouseEvent) => void, extra: Record<string, unknown> = {})}
  <button type="button" class="ic" aria-label={label} onclick={fn} {...extra}><Icon name={icon} size={24} /></button>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={root}
  class="player"
  class:idle={!visible && !paused}
  data-nav-trap
  role="application"
  aria-label="Player de vídeo"
  tabindex="0"
  {onkeydown}
  onpointermove={(e) => e.pointerType === 'mouse' && wake()}
  onpointerleave={() => (overControls = false)}
>
  <video
    bind:this={video}
    playsinline
    poster={poster ?? undefined}
    onplay={() => {
      paused = false;
      wake();
    }}
    onpause={() => {
      paused = true;
      wake();
    }}
    ontimeupdate={() => (time = video!.currentTime)}
    ondurationchange={() => (duration = finite(video!.duration))}
    onprogress={() => (bufferedEnd = bufferAhead() + video!.currentTime)}
    onvolumechange={() => ([volume, muted] = [video!.volume, video!.muted])}
    onwaiting={() => {
      buffering = true;
      stalled = true;
      evaluate();
    }}
    onplaying={() => {
      buffering = false;
      stalled = false;
    }}
    oncanplay={() => (buffering = false)}
  ></video>
  <div class="surface" role="presentation" onpointerup={surfaceUp} ondblclick={() => pointerType === 'mouse' && toggleFullscreen()}></div>

  {#if status === 'loading' || status === 'reconnecting' || (buffering && status === 'ready')}
    <div class="overlay" role="status">
      <Spinner size={48} />
      {#if status === 'reconnecting'}<span class="pill">Reconectando</span>{/if}
    </div>
  {/if}
  {#if status === 'error'}
    <div class="overlay solid">
      <p>Não foi possível carregar o vídeo.</p>
      <Button variant="primary" icon="refresh" onclick={() => attempt++}>Tentar de novo</Button>
    </div>
  {/if}
  <div class="toast" aria-live="polite">{toastText}</div>
  {#if levels[playingLevel]}<div class="badge" aria-hidden="true">{levelName(playingLevel)}</div>{/if}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="controls" inert={!visible && !paused} onpointerenter={() => (overControls = true)} onpointerleave={() => ((overControls = false), wake())}>
    <div
      bind:this={bar}
      class="bar"
      role="slider"
      tabindex="0"
      aria-label="Posição"
      aria-valuemin="0"
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext="{fmt(shown)} de {fmt(duration)}"
      onpointerdown={barDown}
      onpointermove={barMove}
      onpointerup={barUp}
      onpointercancel={barUp}
      onpointerleave={() => !dragging && (hover = null)}
    >
      <div class="track">
        <div class="buffered" style:width={pct(bufferedEnd)}></div>
        <div class="played" style:width={pct(shown)}></div>
      </div>
      <div class="knob" style:left={pct(shown)}></div>
      {#if hover}
        <div class="preview" style:left="{clamp(hover.x, (cue?.w ?? 0) / 2 || 40, Math.max(barWidth - (cue?.w ?? 0) / 2, 40))}px">
          {#if cue}<div class="frame" style:width="{cue.w}px" style:height="{cue.h}px" style:background="url({cue.url}) -{cue.x}px -{cue.y}px no-repeat"></div>{/if}
          <span>{fmt(hover.t)}</span>
        </div>
      {/if}
    </div>

    <div class="row">
      {@render ctl(paused ? 'play' : 'pause', paused ? 'Reproduzir' : 'Pausar', toggle)}
      <span class="time">{fmt(shown)} de {fmt(duration)}</span>
      <span class="grow"></span>
      <span class="vol">
        {@render ctl(muted || volume === 0 ? 'muted' : 'volume', muted ? 'Ativar o som' : 'Silenciar', toggleMute)}
        <input type="range" min="0" max="1" step="0.05" aria-label="Volume" value={muted ? 0 : volume} oninput={(e) => setVolume(+e.currentTarget.value)} />
      </span>
      {#if audioTracks.length > 1}
        <span class="menu-wrap">
          {@render ctl('audio', 'Áudio', (e) => openMenu('audio', e), { 'aria-haspopup': 'menu', 'aria-expanded': menu === 'audio' })}
          {#if menu === 'audio'}
            <div class="menu" role="menu" aria-label="Áudio" data-nav-layer>
              {#each audioTracks as name, i (i)}{@render item(name, i === audioIdx, () => selectAudio(i))}{/each}
            </div>
          {/if}
        </span>
      {/if}
      {#if subTracks.length}
        <span class="menu-wrap">
          {@render ctl('subtitles', 'Legendas', (e) => openMenu('subs', e), { 'aria-haspopup': 'menu', 'aria-expanded': menu === 'subs' })}
          {#if menu === 'subs'}
            <div class="menu" role="menu" aria-label="Legendas" data-nav-layer>
              {@render item('Desligada', subIdx === -1, () => selectSub(-1))}
              {#each subTracks as name, i (i)}{@render item(name, i === subIdx, () => selectSub(i))}{/each}
            </div>
          {/if}
        </span>
      {/if}
      {#if levels.length > 1}
        <span class="menu-wrap">
          {@render ctl('gear', 'Qualidade', (e) => openMenu('quality', e), { 'aria-haspopup': 'menu', 'aria-expanded': menu === 'quality' })}
          {#if menu === 'quality'}
            <div class="menu" role="menu" aria-label="Qualidade" data-nav-layer>
              {@render item(autoLabel, pinned === null, () => selectQuality(null))}
              {#each levels.map((l, i) => ({ l, i })).sort((a, b) => b.l.height - a.l.height || b.l.bitrate - a.l.bitrate) as { l, i } (i)}
                {@render item(`${l.height}p`, pinned === i, () => selectQuality(i))}
              {/each}
            </div>
          {/if}
        </span>
      {/if}
      {#if castAvail}{@render ctl('cast', 'Transmitir para a TV', () => void castTo(src, title).catch(() => {}))}{/if}
      {@render ctl(fullscreen ? 'shrink' : 'expand', fullscreen ? 'Sair da tela cheia' : 'Tela cheia', toggleFullscreen)}
    </div>
  </div>
</div>

<style>
  .player {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    background: #000;
    overflow: hidden;
    color: #fff;
    outline: none;
    touch-action: manipulation;
    user-select: none;
    container-type: size;
  }
  .player:focus-visible {
    box-shadow: inset 0 0 0 3px var(--accent);
  }
  .player:fullscreen {
    aspect-ratio: auto;
    height: 100%;
  }
  .player.idle {
    cursor: none;
  }
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .surface {
    position: absolute;
    inset: 0;
  }
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 14px;
    pointer-events: none;
  }
  .overlay.solid {
    background: color-mix(in srgb, #000 78%, transparent);
    pointer-events: auto;
    text-align: center;
  }
  .pill,
  .badge,
  .toast:not(:empty) {
    background: color-mix(in srgb, #000 70%, transparent);
    border-radius: 999px;
    padding: 4px 14px;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .badge {
    position: absolute;
    top: 14px;
    right: 14px;
    border-radius: var(--radius);
    padding: 4px 10px;
    transition: opacity 0.2s var(--ease);
  }
  .idle .badge {
    opacity: 0;
  }
  .toast {
    position: absolute;
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
    font-size: var(--text-md);
    pointer-events: none;
  }

  .controls {
    position: absolute;
    inset: auto 0 0;
    padding: 56px clamp(8px, 2vw, 20px) 8px;
    background: linear-gradient(to top, color-mix(in srgb, #000 85%, transparent), transparent);
    transition: opacity 0.2s var(--ease);
    pointer-events: none; /* o degradê não rouba toque do vídeo */
  }
  .controls > * {
    pointer-events: auto;
  }
  .idle .controls {
    opacity: 0;
  }
  .idle .controls > * {
    pointer-events: none;
  }
  .bar {
    position: relative;
    height: var(--tap);
    display: flex;
    align-items: center;
    cursor: pointer;
    touch-action: none;
    border-radius: var(--radius);
  }
  .track {
    position: relative;
    width: 100%;
    height: 4px;
    background: color-mix(in srgb, #fff 28%, transparent);
    border-radius: 2px;
    transition: height 0.12s var(--ease);
  }
  .bar:hover .track,
  .bar:focus-visible .track {
    height: 7px;
  }
  .buffered,
  .played {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: inherit;
  }
  .buffered {
    background: color-mix(in srgb, #fff 35%, transparent);
  }
  .played {
    background: var(--accent);
  }
  .knob {
    position: absolute;
    width: 14px;
    height: 14px;
    margin-left: -7px;
    border-radius: 50%;
    background: var(--accent);
    pointer-events: none;
  }
  .bar:focus-visible {
    box-shadow: var(--focus-ring);
  }
  .preview {
    position: absolute;
    bottom: calc(100% - 4px);
    transform: translateX(-50%);
    display: grid;
    justify-items: center;
    gap: 4px;
    pointer-events: none;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    text-shadow: 0 1px 3px #000;
  }
  .frame {
    border: 2px solid #fff;
    border-radius: var(--radius);
    box-sizing: content-box;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .grow {
    flex: 1;
  }
  .time {
    margin-left: 8px;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .ic {
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    padding: 0;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  .ic:hover {
    background: color-mix(in srgb, #fff 16%, transparent);
  }
  .ic:focus-visible {
    box-shadow: var(--focus-ring);
    outline: none;
  }
  .vol {
    display: flex;
    align-items: center;
  }
  .vol input {
    width: 84px;
    accent-color: var(--accent);
  }
  @media (hover: none), (max-width: 620px) {
    .vol input {
      display: none;
    }
  }
  @media (max-width: 480px) {
    .time {
      font-size: 12px;
    }
  }
  .menu-wrap {
    position: relative;
  }
  .menu {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    min-width: 190px;
    max-height: max(96px, min(60vh, calc(100cqh - 132px)));
    overflow: auto;
    padding: 6px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.5);
  }
  .menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: var(--tap);
    padding: 0 12px 0 6px;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--raised);
  }
  .menu button:focus-visible {
    background: var(--raised);
    box-shadow: var(--focus-ring);
    outline: none;
  }
  .tick {
    display: grid;
    width: 20px;
    color: var(--accent);
  }

  @media (prefers-reduced-motion: reduce) {
    .controls,
    .badge,
    .track {
      transition: none;
    }
  }
</style>
