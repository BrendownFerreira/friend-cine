<script lang="ts">
  import Hls from 'hls.js';
  import { untrack, type Snippet } from 'svelte';
  import Button from '../ui/Button.svelte';
  import Icon, { type IconName } from '../ui/Icon.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { languageName } from '../editor/tracks';
  import { decideLevel, startLevel } from './abr';
  import { createPlayerAdapter } from './adapter';
  import { castRemote, castTo, initCast, onCastSession } from './cast';
  import { completeSubtitle, initialSubtitle } from './subtitle-default';
  import { createMediaRecovery, MEDIA_DOWN_TEXT } from './recovery';
import { cueAt, parseThumbsVtt, type ThumbCue } from './thumbs';
  import type { PlayerAdapter } from '../sala/sync';
  import { qualityName } from '../titulo/playable-state';

  type Props = {
    src: string;
    thumbs?: string | null;
    poster?: string | null;
    title?: string;
    /** Aviso discreto sobre o vídeo (ex.: "Esperando Ana carregar…"). */
    notice?: string;
    adapter?: PlayerAdapter;
    /** Dispara uma vez por montagem, na primeira vez que o vídeo fica pronto; "Tentar de novo" não dispara de novo. */
    onready?: (adapter: PlayerAdapter) => void;
    /** Camada sobre o vídeo e os controles, dentro da raiz (aparece também em tela cheia); o teclado dela não mexe no player. */
    layer?: Snippet;
    /** Link vencido (403): a página pede um link novo e troca `src`/`thumbs`; o player retoma na mesma posição. Sem ela, o 403 é erro. */
    renew?: () => Promise<void>;
  };
  let { src, thumbs = null, poster = null, title = '', notice = '', adapter = $bindable(), onready, layer, renew }: Props = $props();

  type Menu = 'audio' | 'subs' | 'quality';
  const HIDE_MS = 3000;
  const STALL_MS = 1500; // igual ao do abr.ts: reavalia quando a trava completa esse tempo
  const SLOW_START_MS = 8000; // partida ou seek que não toca nesse tempo conta como trava: desce um nível e tenta de novo
  const BAND_KEY = 'friend-cine:banda'; // última banda medida, para o próximo vídeo não partir do topo às cegas
  const MAX_RETRIES = 3;

  let root = $state<HTMLDivElement>();
  let video = $state<HTMLVideoElement>();
  let bar = $state<HTMLDivElement>();
  let layerEl = $state<HTMLDivElement>();

  let status = $state<'loading' | 'ready' | 'reconnecting' | 'down' | 'error'>('loading');
  let attempt = $state(0);
  let paused = $state(true);
  let buffering = $state(false);
  let time = $state(0);
  let duration = $state(0);
  let bufferedEnd = $state(0);
  let volume = $state(1);
  let muted = $state(false);
  let fullscreen = $state(false);
  let autoArmed = true;
  let visible = $state(true);
  let overControls = false;
  let menu = $state<Menu | null>(null);
  let toastText = $state('');
  let castAvail = $state(false);
  let casting = $state(false);
  let cc = $state('');

  let levels = $state<{ width: number; height: number; bitrate: number }[]>([]);
  let playingLevel = $state(-1);
  let pinned = $state<number | null>(null);
  let audioTracks = $state<string[]>([]);
  let audioIdx = $state(-1);
  let subTracks = $state<string[]>([]);
  let subForced = $state<{ forced: boolean }[]>([]); // por faixa, para a tecla C não ligar a forçada
  let subIdx = $state(-1);

  let cues = $state<ThumbCue[]>([]);
  let scrub = $state<number | null>(null);
  let hover = $state<{ x: number; t: number; w: number } | null>(null);
  let dragging = false;

  let hls: Hls | null = null;
  let topLevel = -1;
  let target = -1;
  // ABR: só vale travar depois do primeiro "playing" (a espera de um seek ou da partida não é falta de banda)
  let settled = false;
  let stalledSince = 0;
  let downAt = 0;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  // posição a retomar quando "Tentar de novo" recarrega; onready dispara uma vez por montagem
  let resumeAt = 0;
  let readyFired = false;
  // a recarga pausa o elemento: quem estava tocando volta a tocar quando o vídeo fica pronto de novo
  let resumePlay = false;
  const keepPlaying = () => (resumePlay ||= !!video && !video.paused);
  const recovery = createMediaRecovery({
    get renew() {
      return renew;
    },
    position: () => video?.currentTime ?? 0,
    source: () => src,
    resumeAt: (t) => (keepPlaying(), (resumeAt = t)),
    reload: () => attempt++,
    down: () => (status = 'down'),
    error: () => (status = 'error'),
  });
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

  // nome pela classe da tela, como nos streamings: 1920×800 (filme largo) é 1080p, não 800p
  // faixa sem rótulo chega com NAME igual ao código, ou "<código>, forçada" (hls.ts); no menu o código vira o nome do idioma
  const trackName = (t: { name: string; lang?: string }) =>
    t.lang && (t.name === t.lang || t.name.startsWith(`${t.lang}, `)) ? languageName(t.lang) + t.name.slice(t.lang.length) : t.name;
  const levelName = (i: number) => (levels[i] ? qualityName(levels[i].width, levels[i].height) : '');
  const autoLabel = $derived(pinned === null && levels[playingLevel] ? `Auto (${levelName(playingLevel)})` : 'Auto');
  const shown = $derived(scrub ?? time);

  // ---- carregamento e hls ----
  const bufferAhead = () => {
    if (!video) return 0;
    const b = video.buffered;
    for (let i = 0; i < b.length; i++) if (video.currentTime >= b.start(i) - 0.1 && video.currentTime <= b.end(i)) return b.end(i) - video.currentTime;
    return 0;
  };

  // partida e seek não passam pela trava comum (settled é falso); sem isto, o 4K numa rede fraca fica no spinner sem descer
  function slowStart() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (!video || settled) return;
      if (!video.paused && video.readyState < 3) evaluate(true); // pausado ou já com dados à frente: não é falta de banda
      slowStart();
    }, SLOW_START_MS);
  }

  function evaluate(slow = false) {
    if (!hls || !video || pinned !== null) return;
    const next = decideLevel({
      levels,
      current: target,
      bufferAhead: bufferAhead(),
      stalledMs: slow ? SLOW_START_MS : stalledSince ? Date.now() - stalledSince : 0,
      seeking: slow ? false : video.seeking,
      bandwidthEstimate: hls.bandwidthEstimate,
      msSinceDown: downAt ? Date.now() - downAt : Infinity,
      pinned,
    });
    if (next === target) return;
    const lower = (levels[next]!.height - levels[target]!.height || levels[next]!.bitrate - levels[target]!.bitrate) < 0;
    target = next;
    if (lower) {
      downAt = Date.now();
      hls.currentLevel = next; // aborta o fragmento lento
    } else hls.loadLevel = next; // nextLevel descartaria o buffer à frente
  }

  function ready() {
    status = 'ready';
    if (resumePlay) {
      resumePlay = false;
      video?.play().catch(() => {});
    }
    if (readyFired) return;
    readyFired = true;
    onready?.(adapter!);
  }

  function load(url: string, el: HTMLVideoElement) {
    status = 'loading';
    levels = [];
    audioTracks = subTracks = [];
    pinned = null;
    playingLevel = -1;
    settled = false;
    stalledSince = downAt = 0;
    cc = '';
    const startAt = resumeAt;
    resumeAt = 0;
    if (!Hls.isSupported()) {
      // Safari/iOS sem MSE: HLS nativo, sem menus de qualidade/áudio
      const onMeta = () => {
        if (startAt) el.currentTime = startAt;
        ready();
      };
      const onErr = () => (status = 'error');
      el.addEventListener('loadedmetadata', onMeta);
      el.addEventListener('error', onErr);
      el.src = url;
      return () => {
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('error', onErr);
        el.removeAttribute('src');
      };
    }
    const h = new Hls({ capLevelToPlayerSize: false, maxBufferLength: 60, autoStartLoad: false, preserveManualLevelOnError: true, startPosition: startAt || -1 });
    hls = h;
    let retries = 0;
    h.on(Hls.Events.MANIFEST_PARSED, (_e, d) => {
      levels = d.levels.map((l) => ({ width: l.width, height: l.height, bitrate: l.bitrate }));
      topLevel = levels.reduce((best, l, i) => (l.height > levels[best]!.height || (l.height === levels[best]!.height && l.bitrate > levels[best]!.bitrate) ? i : best), 0);
      let band = 0;
      try {
        band = Number(localStorage.getItem(BAND_KEY)) || 0;
      } catch {
        // sem armazenamento: parte do topo
      }
      target = startLevel(levels, band);
      h.startLevel = target;
      h.loadLevel = target; // modo manual: o "Auto" é o decideLevel, não o do hls.js
      h.startLoad(startAt || -1);
      slowStart();
      ready();
    });
    h.on(Hls.Events.LEVEL_SWITCHED, (_e, d) => (playingLevel = d.level));
    h.on(Hls.Events.FRAG_BUFFERED, () => {
      retries = 0;
      recovery.buffered();
      if (status === 'reconnecting') status = 'ready';
      try {
        localStorage.setItem(BAND_KEY, String(Math.round(h.bandwidthEstimate)));
      } catch {
        // sem armazenamento: o próximo vídeo parte do topo
      }
      evaluate();
    });
    h.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, d) => {
      audioTracks = d.audioTracks.map(trackName);
      audioIdx = h.audioTrack;
    });
    h.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_e, d) => (audioIdx = d.id));
    h.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_e, d) => {
      subTracks = d.subtitleTracks.map(trackName);
      subForced = d.subtitleTracks.map((t) => ({ forced: Boolean(t.forced) }));
      h.subtitleDisplay = false; // a legenda é desenhada aqui (.cc), não pelo navegador
      h.subtitleTrack = subIdx = initialSubtitle(d.subtitleTracks);
    });
    h.on(Hls.Events.ERROR, (_e, d) => {
      // legenda, áudio e chave que falham sem ser fatais não interrompem o vídeo
      const sideTrack = [Hls.ErrorDetails.SUBTITLE_LOAD_ERROR, Hls.ErrorDetails.SUBTITLE_TRACK_LOAD_TIMEOUT, Hls.ErrorDetails.AUDIO_TRACK_LOAD_ERROR, Hls.ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT].includes(d.details);
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (!d.fatal) {
          if (!sideTrack) status = 'reconnecting';
        } else {
          // o status HTTP do erro fatal vem em `response.code` (hls.js 1.7: o erro de pedaço e o de lista o preenchem; timeout e queda de rede, não)
          recovery.handle(d.response?.code, () => {
            if (++retries > MAX_RETRIES) return void (status = 'error');
            status = 'reconnecting';
            // sem manifesto não há o que retomar: recarrega a fonte
            const noManifest = d.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR || d.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT || !levels.length;
            setTimeout(() => hls === h && (noManifest ? h.loadSource(url) : h.startLoad(video?.currentTime ?? -1)), 1000 * retries);
          });
        }
      } else if (d.fatal) {
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && ++retries <= 2) h.recoverMediaError();
        else status = 'error';
      }
    });
    h.attachMedia(el);
    h.loadSource(url);
    return () => {
      recovery.dispose();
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

  // Transmitindo: o vídeo daqui continua seguindo a sala, mudo, e o Chromecast recebe o mesmo play, pausa e posição
  $effect(() => {
    if (!castAvail) return;
    return onCastSession((active) => {
      casting = active;
      if (video) video.muted = active;
    });
  });
  const remote = $derived(casting ? castRemote() : null);
  const mirror = () => video && remote?.sync(!video.paused, video.currentTime);

  $effect(() => {
    const onFs = () => {
      fullscreen = document.fullscreenElement === root;
      // saiu da tela cheia com o aparelho ainda deitado (ou a trava ainda soltando): só volta a entrar sozinho depois de ficar em pé
      if (!fullscreen) autoArmed = false;
      if (fullscreen || !locked) return;
      locked = false;
      try {
        orientation()?.unlock();
      } catch {
        /* navegador sem trava de orientação */
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      clearTimeout(hideTimer);
      clearTimeout(toastTimer);
      clearTimeout(tapTimer);
      clearTimeout(stallTimer);
    };
  });

  // celular deitado com o vídeo tocando: entra em tela cheia sozinho (o navegador pode recusar sem um toque recente)
  $effect(() => {
    const o = orientation();
    if (!o) return;
    const onTurn = () => {
      if (!o.type.startsWith('landscape')) return void (autoArmed = true);
      if (autoArmed && remoteMode() && !document.fullscreenElement && video && !video.paused) toggleFullscreen();
    };
    o.addEventListener('change', onTurn);
    return () => o.removeEventListener('change', onTurn);
  });

  // Legenda própria: o hls.js só carrega as cues; quem desenha é o .cc
  function refreshCc() {
    const tracks = [...(video?.textTracks ?? [])].filter((t) => t.mode !== 'disabled' && (t.kind === 'subtitles' || t.kind === 'captions'));
    cc = subIdx < 0 ? '' : tracks.flatMap((t) => [...(t.activeCues ?? [])].map((c) => (c as VTTCue).text.replace(/<[^>]+>/g, ''))).join('\n');
  }
  $effect(() => {
    const list = video?.textTracks;
    if (!list) return;
    const hook = () => {
      for (const t of list) t.oncuechange = refreshCc;
      refreshCc();
    };
    list.addEventListener('addtrack', hook);
    list.addEventListener('change', hook);
    hook();
    return () => {
      list.removeEventListener('addtrack', hook);
      list.removeEventListener('change', hook);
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
  // celular: a tela cheia deita o vídeo e segura assim, mesmo com a rotação automática do aparelho desligada
  const orientation = () => (typeof screen === 'undefined' ? undefined : (screen.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined));
  let locked = false;
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (root?.requestFullscreen)
      void root
        .requestFullscreen()
        .then(() => remoteMode() && orientation()?.lock?.('landscape').then(() => (locked = true)))
        .catch(() => {});
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }
  function toggleSubs() {
    if (!hls || !subTracks.length) return;
    selectSub(subIdx === -1 ? completeSubtitle(subForced) : -1);
    say(subIdx === -1 ? 'Legenda desligada' : `Legenda: ${subTracks[subIdx]}`);
  }
  function selectSub(i: number) {
    if (!hls) return;
    hls.subtitleTrack = subIdx = i;
    refreshCc();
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
    return { x, t: (x / r.width) * finite(duration), w: r.width };
  }
  function barDown(e: PointerEvent) {
    if (e.button !== 0) return;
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
    if (layerEl?.contains(t)) return;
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
    if (arrow && wasVisible && remote && ((onBar && k === 'ArrowUp') || (onButton && k === 'ArrowDown'))) {
      // bordas do player: o foco sai para o que está em cima ou embaixo dele
      e.preventDefault();
      return void t.dispatchEvent(new CustomEvent('nav:leave', { bubbles: true, detail: k }));
    }
    if (onBar && (k === 'Home' || k === 'End') && video) {
      e.preventDefault();
      return void (video.currentTime = k === 'Home' ? 0 : finite(video.duration));
    }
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
    if (menu) return closeMenu(); // o toque que fecha o menu não pausa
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
      mirror();
      wake();
    }}
    onpause={() => {
      paused = true;
      mirror();
      wake();
    }}
    onseeked={mirror}
    ontimeupdate={() => (time = video!.currentTime)}
    ondurationchange={() => (duration = finite(video!.duration))}
    onprogress={() => (bufferedEnd = bufferAhead() + video!.currentTime)}
    onvolumechange={() => ([volume, muted] = [video!.volume, video!.muted])}
    onseeking={() => {
      settled = false;
      stalledSince = 0;
      slowStart();
    }}
    onwaiting={() => {
      buffering = true;
      if (!settled || video!.seeking || stalledSince) return;
      stalledSince = Date.now();
      stallTimer = setTimeout(() => evaluate(), STALL_MS + 50);
    }}
    onplaying={() => {
      buffering = false;
      settled = true;
      stalledSince = 0;
      clearTimeout(stallTimer);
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
  {#if status === 'down'}
    <div class="overlay solid" role="status">
      <p>{MEDIA_DOWN_TEXT}</p>
      <Spinner size={32} />
    </div>
  {/if}
  {#if status === 'error'}
    <div class="overlay solid">
      <p>Não foi possível carregar o vídeo.</p>
      <Button variant="primary" icon="refresh" onclick={() => {
          resumeAt = video?.currentTime ?? 0;
          keepPlaying();
          recovery.reset();
          attempt++;
        }}>Tentar de novo</Button>
    </div>
  {/if}
  {#if cc}<div class="cc" aria-hidden="true">{cc}</div>{/if}
  <!-- toque: play/pausa grande no meio, acima da legenda e da barra, enquanto os controles estão à mostra (no mouse o clique no vídeo já faz isso) -->
  {#if status === 'ready' && !buffering}
    <button type="button" class="center" class:paused tabindex="-1" aria-label={paused ? 'Reproduzir' : 'Pausar'} inert={!visible && !paused} onclick={() => (toggle(), wake())}>
      <Icon name={paused ? 'play' : 'pause'} size={32} />
    </button>
  {/if}
  <div class="toast" aria-live="polite">{toastText}</div>
  {#if notice}<div class="notice" role="status">{notice}</div>{/if}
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
        <div class="preview" style:left="{clamp(hover.x, (cue?.w ?? 0) / 2 || 40, Math.max(hover.w - (cue?.w ?? 0) / 2, 40))}px">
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
          {@render ctl('quality', 'Qualidade', (e) => openMenu('quality', e), { 'aria-haspopup': 'menu', 'aria-expanded': menu === 'quality' })}
          {#if menu === 'quality'}
            <div class="menu" role="menu" aria-label="Qualidade" data-nav-layer>
              {@render item(autoLabel, pinned === null, () => selectQuality(null))}
              {#each levels.map((l, i) => ({ l, i })).sort((a, b) => b.l.height - a.l.height || b.l.bitrate - a.l.bitrate) as { l, i } (i)}
                {@render item(qualityName(l.width, l.height), pinned === i, () => selectQuality(i))}
              {/each}
            </div>
          {/if}
        </span>
      {/if}
      {#if castAvail}{@render ctl('cast', 'Transmitir para a TV', () => void castTo(src, title, video?.currentTime ?? 0).then(mirror).catch(() => {}))}{/if}
      {@render ctl(fullscreen ? 'shrink' : 'expand', fullscreen ? 'Sair da tela cheia' : 'Tela cheia', toggleFullscreen)}
    </div>
  </div>
  {#if layer}<div class="layer" bind:this={layerEl}>{@render layer()}</div>{/if}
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
  .layer {
    position: absolute;
    inset: 0;
    pointer-events: none; /* vazia, não rouba toque do player */
  }
  .layer > :global(*) {
    pointer-events: auto;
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
  /* vídeo que não carregou não tem o que controlar; no player baixo a barra cortava o Tentar de novo */
  .overlay.solid ~ .controls {
    display: none;
  }
  .pill,
  .badge,
  .toast:not(:empty) {
    background: color-mix(in srgb, #000 70%, transparent);
    border-radius: var(--radius-pill);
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

  .notice {
    position: absolute;
    top: 14px;
    left: 14px;
    max-width: calc(100% - 28px);
    padding: 6px 14px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, #000 70%, transparent);
    font-size: var(--text-sm);
    font-weight: 600;
    pointer-events: none;
  }

  .cc {
    position: absolute;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    max-width: 80%;
    padding: 2px 10px;
    background: color-mix(in srgb, #000 62%, transparent);
    border-radius: var(--radius);
    font-size: clamp(14px, 4cqh, 28px);
    line-height: 1.3;
    text-align: center;
    white-space: pre-line;
    text-shadow: 0 1px 3px #000;
    pointer-events: none;
    transition: bottom 0.2s var(--ease);
  }
  /* com os controles à mostra, a legenda sobe para não ficar embaixo da barra */
  .player:not(.idle) .cc {
    bottom: calc(var(--tap) * 2 + 24px);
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
  .center {
    position: absolute;
    top: 50%;
    left: 50%;
    display: none;
    place-items: center;
    width: 64px;
    height: 64px;
    margin: -48px 0 0 -32px; /* um pouco acima do meio: no celular em pé a barra de posição fica logo abaixo */
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, #000 55%, transparent);
    color: #fff;
    cursor: pointer;
    transition: opacity 0.2s var(--ease);
  }
  /* o ícone de play é triangular: um empurrão para parecer centrado */
  .paused :global(svg) {
    translate: 2px 0;
  }
  @media (hover: none) {
    .center {
      display: grid;
    }
    /* player baixo (celular em pé): entre o botão do meio e a barra não cabe uma linha, então a legenda passa para cima do botão */
    @container (max-height: 360px) {
      .player:not(.idle) .cc {
        bottom: calc(50% + 56px);
      }
    }
  }
  .idle .center {
    opacity: 0;
    pointer-events: none;
  }
  /* tela cheia em paisagem: controles e selos fora do entalhe e da barra de gestos */
  .player:fullscreen .controls {
    padding-left: max(clamp(8px, 2vw, 20px), var(--safe-left));
    padding-right: max(clamp(8px, 2vw, 20px), var(--safe-right));
    padding-bottom: max(8px, var(--safe-bottom));
  }
  .player:fullscreen .badge {
    top: max(14px, var(--safe-top));
    right: max(14px, var(--safe-right));
  }
  .player:fullscreen .notice {
    top: max(14px, var(--safe-top));
    left: max(14px, var(--safe-left));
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
    flex: none; /* a fileira estreita não encolhe o alvo de toque */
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
    height: 24px; /* área de toque do controle */
    accent-color: var(--text);
  }
  @media (hover: none), (max-width: 620px) {
    .vol input {
      display: none;
    }
  }
  @media (max-width: 480px) {
    .time {
      font-size: var(--text-xs);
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
    box-shadow: var(--shadow-float);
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
    color: var(--text);
  }

  /* celular em retrato: o player é baixo, o menu vira grade que ocupa a área toda */
  @container (max-height: 320px) {
    .menu-wrap {
      position: static;
    }
    .menu {
      inset: auto 6px 6px auto;
      max-height: calc(100cqh - 12px);
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-content: start;
      width: min(320px, calc(100cqw - 12px));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .cc,
    .controls,
    .badge,
    .center,
    .track {
      transition: none;
    }
  }
</style>
