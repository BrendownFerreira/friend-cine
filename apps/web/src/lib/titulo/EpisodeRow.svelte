<script lang="ts">
  import type { EpisodeListItem } from '@friend-cine/shared';
  import Icon from '../ui/Icon.svelte';
  import { formatDuration } from '../ui/format';
  import { HoverPreview, releaseVideo } from '../ui/hover-preview.svelte';
  import { watchState } from './playable-state';

  // shortcut: o contrato não traz duração por episódio; usa a duração do título (em minutos) como estimativa
  type Props = { episode: EpisodeListItem; runtime: number | null; onwatch: (episode: EpisodeListItem, trigger: HTMLElement) => void };
  let { episode: e, runtime, onwatch }: Props = $props();

  const states = {
    ready: { text: 'Pronto', tone: 'ok' },
    queued: { text: 'Em preparo', tone: 'info' },
    processing: { text: 'Em preparo', tone: 'info' },
    failed: { text: 'Falhou', tone: 'bad' },
    off: { text: 'Sem versão', tone: 'off' },
  } as const;

  const watch = $derived(watchState({ originalState: e.playableId ? e.state : null }));
  const status = $derived(states[e.state ?? 'off']);
  const name = $derived(e.name ?? `Episódio ${e.number}`);
  // a imagem do TMDB primeiro; sem ela, o quadro tirado do próprio vídeo
  const thumb = $derived(e.stillUrl ?? e.posterUrl);
  let broken = $state<string | null>(null);
  const preview = new HoverPreview(() => (watch.canWatch ? e.previewUrl : null));

  function onclick(ev: MouseEvent) {
    if (preview.takeClick(ev)) onwatch(e, ev.currentTarget as HTMLElement);
  }
</script>

<li class="item">
  <button
    type="button"
    class="row"
    disabled={!watch.canWatch}
    aria-label={`Assistir junto: episódio ${e.number}, ${name}`}
    aria-describedby={watch.reason ? `why-${e.id}` : undefined}
    {...preview.handlers}
    {onclick}
  >
    <span class="thumb">
      {#if thumb && broken !== thumb}
        <img src={thumb} alt="" loading="lazy" draggable="false" onerror={() => (broken = thumb)} />
      {:else}
        <span class="fallback" aria-hidden="true">{e.number}</span>
      {/if}
      {#if preview.previewing && e.previewUrl}
        <video class:on={preview.playing} src={e.previewUrl} muted loop autoplay playsinline disablepictureinpicture onplaying={() => (preview.playing = true)} use:releaseVideo></video>
      {/if}
      {#if watch.canWatch}<span class="play" aria-hidden="true"><Icon name="play" size={20} /></span>{/if}
    </span>
    <span class="text">
      <span class="name"><span class="num">{e.number}</span>{name}</span>
      <span class="meta">
        {#if runtime}<span>{formatDuration(runtime * 60)}</span>{/if}
        {#if e.state !== 'ready'}<span class="state {status.tone}">{status.text}</span>{/if}
      </span>
      {#if e.overview}<span class="overview">{e.overview}</span>{/if}
    </span>
  </button>
  {#if watch.reason}<p class="why" id={`why-${e.id}`}>{watch.reason}</p>{/if}
</li>

<style>
  .item {
    border-top: 1px solid var(--line);
  }
  .row {
    display: grid;
    grid-template-columns: 136px 1fr;
    gap: 14px;
    align-items: center;
    width: 100%;
    padding: 12px 8px;
    margin: 0 -8px;
    box-sizing: content-box;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    transition: background-color 0.18s var(--ease);
  }
  .row:hover:not(:disabled) {
    background: var(--raised);
  }
  .row:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .row:disabled {
    cursor: default;
  }
  .row:disabled .thumb {
    opacity: 0.55;
  }
  .thumb {
    position: relative;
    display: block;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: calc(var(--radius) - 2px);
    background: var(--raised);
  }
  img,
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  video {
    opacity: 0;
    transition: opacity 0.2s var(--ease);
  }
  video.on {
    opacity: 1;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-xl);
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .play {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: #fff;
    background: radial-gradient(circle at center, rgb(0 0 0 / 0.45) 0 22px, transparent 23px);
    opacity: 0;
    transform: scale(0.85);
    transition:
      opacity 0.18s var(--ease),
      transform 0.18s var(--ease);
  }
  .row:hover .play,
  .row:focus-visible .play {
    opacity: 1;
    transform: scale(1);
  }
  /* a prévia tocando já diz o que é: o botão sai da frente */
  .thumb:has(video.on) .play {
    opacity: 0;
  }
  .text {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .name {
    font-size: 1.0625rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .num {
    margin-right: 8px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .meta:empty {
    display: none;
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .state::before {
    content: '';
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
  }
  .info {
    color: var(--info);
  }
  .bad {
    color: var(--bad);
  }
  .off::before {
    background: transparent;
    border: 1.5px solid currentColor;
  }
  .overview {
    display: none;
    max-width: 62ch;
    color: var(--muted);
    line-height: 1.45;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .why {
    margin: -6px 0 12px 150px;
    color: var(--muted);
    font-size: 0.9375rem;
  }
  @media (min-width: 720px) {
    .row {
      grid-template-columns: 240px 1fr;
      gap: 20px;
      padding: 14px 10px;
      margin: 0 -10px;
    }
    .overview {
      display: -webkit-box;
    }
    .why {
      margin-left: 260px;
      font-size: var(--text-sm);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row,
    .play {
      transition: none;
    }
  }
</style>
