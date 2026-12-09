<script lang="ts">
  import type { EpisodeListItem } from '@friend-cine/shared';
  import { changes } from '../assistir/changes';
  import { markSeen, markUnseen } from '../assistir/continue';
  import { progressRatio, readVideoProgress } from '../assistir/progress';
  import WatchBar from '../assistir/WatchBar.svelte';
  import Icon from '../ui/Icon.svelte';
  import { formatDuration, localToday } from '../ui/format';
  import { HoverPreview, releaseVideo } from '../ui/hover-preview.svelte';
  import { showNotice } from '../ui/notice';
  import { missingEpisodeLabel, watchState } from './playable-state';

  // shortcut: o contrato não traz duração por episódio; usa a duração do título (em minutos) como estimativa
  type Props = { episode: EpisodeListItem; runtime: number | null; titleId?: number };
  let { episode: e, runtime, titleId }: Props = $props();

  // o progresso mora no navegador (sem localStorage, a leitura dá null)
  const ratio = $derived.by(() => {
    void $changes; // marcar visto, não visto ou desfazer, aqui ou em outra tela, atualiza a barra
    return e.playableId ? progressRatio(readVideoProgress(e.playableId, titleId)) : null;
  });
  const seen = $derived(ratio === 1 ? ', visto' : ratio !== null ? `, parou em ${Math.round(ratio * 100)}%` : '');

  const states = {
    ready: { text: 'Pronto', tone: 'ok' },
    queued: { text: 'Em preparo', tone: 'info' },
    processing: { text: 'Em preparo', tone: 'info' },
    failed: { text: 'Falhou', tone: 'bad' },
    off: { text: 'Sem versão', tone: 'off' },
  } as const;

  const watch = $derived(watchState({ originalState: e.playableId ? e.state : null }));
  const status = $derived(states[e.state ?? 'off']);
  // episódio que o TMDB conhece e o acervo ainda não tem: o texto toma o lugar do estado e é o motivo de o botão estar desligado
  const missing = $derived(e.playableId === null ? missingEpisodeLabel(e.airDate, localToday()) : null);
  const name = $derived(e.name ?? `Episódio ${e.number}`);
  // a imagem do TMDB primeiro; sem ela, o quadro tirado do próprio vídeo
  const thumb = $derived(e.stillUrl ?? e.posterUrl);
  let broken = $state<string | null>(null);
  const preview = new HoverPreview(() => (watch.canWatch ? e.previewUrl : null));
  const describedby = $derived(missing ? `missing-${e.id}` : watch.reason ? `why-${e.id}` : undefined);

  // só episódio pronto: sem versão não há o que ter visto aqui. O mesmo botão desfaz o que fez, e o aviso também
  function toggleSeen(button: HTMLElement) {
    if (titleId === undefined || e.playableId === null) return;
    const was = ratio === 1;
    const undo = was ? markUnseen(titleId, [e.playableId]) : markSeen(titleId, [e.playableId]);
    showNotice(`Episódio ${e.number} marcado como ${was ? 'não visto' : 'visto'}`, undo, () => button.focus({ preventScroll: true }));
  }
</script>

{#snippet body()}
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
      <WatchBar {ratio} />
    </span>
    <span class="text">
      <span class="name"><span class="num">{e.number}</span>{name}</span>
      <span class="meta">
        {#if runtime}<span>{formatDuration(runtime * 60)}</span>{/if}
        {#if ratio === 1}<span class="seen-tag"><Icon name="check" size={14} />Visto</span>{/if}
        {#if missing}
          <span class="state off" id={`missing-${e.id}`}>{missing}</span>
        {:else if e.state !== 'ready'}
          <span class="state {status.tone}">{status.text}</span>
        {/if}
      </span>
      {#if e.overview}<span class="overview">{e.overview}</span>{/if}
    </span>
{/snippet}

<li class="item">
  {#if watch.canWatch}
    <!-- soltar depois de segurar para ver a prévia não abre o vídeo -->
    <a class="card" href={`/assistir/${e.playableId}`} draggable="false" aria-label={`Assistir: episódio ${e.number}, ${name}${seen}`} aria-describedby={describedby} {...preview.handlers} onclick={(ev) => preview.takeClick(ev)}>
      {@render body()}
    </a>
  {:else}
    <!-- sem arquivo pronto: nada para tocar, então sem link, fora da ordem de tabulação e sem prévia -->
    <div class="card" role="group" aria-disabled="true" aria-label={`Episódio ${e.number}, ${name}`} aria-describedby={describedby}>
      {@render body()}
    </div>
  {/if}
  {#if watch.reason && !missing}<p class="why" id={`why-${e.id}`}>{watch.reason}</p>{/if}
  {#if titleId !== undefined && watch.canWatch}
    <button type="button" class="mark" onclick={(ev) => toggleSeen(ev.currentTarget)}>
      <Icon name={ratio === 1 ? 'close' : 'check'} size={16} />{ratio === 1 ? 'Marcar como não visto' : 'Marcar como visto'}<span class="visually-hidden">: episódio {e.number}, {name}</span>
    </button>
  {/if}
</li>

<style>
  .item {
    display: grid;
    align-content: start;
    gap: 6px;
    min-width: 0;
  }
  /* celular: miniatura à esquerda com número, nome, duração e estado ao lado; o resumo ocupa a largura toda embaixo.
     O .text some da caixa (display: contents) para os filhos entrarem na grade do cartão */
  .card {
    display: grid;
    grid-template-columns: clamp(124px, 38%, 168px) minmax(0, 1fr);
    grid-template-rows: auto auto 1fr;
    align-content: start;
    gap: 4px 12px;
    width: 100%;
    border-radius: var(--radius);
    color: inherit;
    text-decoration: none;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
  }
  .card:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 4px;
  }
  .card[aria-disabled='true'] .thumb {
    opacity: 0.55;
  }
  .thumb {
    grid-row: 1 / 4;
    align-self: start;
    position: relative;
    display: block;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  img,
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  img {
    transition: filter 0.18s var(--ease);
  }
  a.card:hover img,
  .card:focus-visible img {
    filter: brightness(0.8);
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
    color: var(--text);
    background: radial-gradient(circle at center, color-mix(in srgb, var(--bg) 60%, transparent) 0 22px, transparent 23px);
    opacity: 0;
    transform: scale(0.85);
    transition:
      opacity 0.18s var(--ease),
      transform 0.18s var(--ease);
  }
  .card:hover .play,
  .card:focus-visible .play {
    opacity: 1;
    transform: scale(1);
  }
  /* a prévia tocando já diz o que é: o botão sai da frente */
  .thumb:has(video.on) .play {
    opacity: 0;
  }
  .text {
    display: contents;
  }
  .name {
    font-size: var(--text-ui);
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .num {
    margin-right: 6px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .meta {
    align-self: start;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 12px;
    color: var(--muted);
    font-size: var(--text-sm);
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
  .seen-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--ok);
    font-weight: 600;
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
    grid-column: 1 / -1;
    display: -webkit-box;
    margin-top: 6px;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.45;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .why {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .mark {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    margin-left: -8px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }
  .mark:hover {
    color: var(--text);
    background: color-mix(in srgb, var(--text) 8%, transparent);
  }
  /* no toque o alvo chega a 44 px */
  @media (pointer: coarse) {
    .mark {
      min-height: var(--tap);
    }
  }
  @media (min-width: 560px) {
    .card {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: none;
      gap: 10px;
    }
    .thumb {
      grid-row: auto;
    }
    .text {
      display: grid;
      gap: 3px;
      min-width: 0;
    }
    .name {
      font-size: var(--text-md);
    }
    .overview {
      margin-top: 2px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    img,
    .play {
      transition: none;
    }
  }
</style>
