<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import Skeleton from '../ui/Skeleton.svelte';
  import type { ContinueCard } from './continue';
  import WatchBar from './WatchBar.svelte';

  // `card` nulo: os dados do episódio ainda vêm, e o esqueleto guarda o lugar do cartão
  type Props = { card: ContinueCard | null; onseen?: () => void; onhide?: () => void };
  let { card, onseen, onhide }: Props = $props();

  let broken = $state(false);
  $effect(() => {
    void card?.image;
    broken = false;
  });
  const sub = $derived(card?.code ? (card.episodeName ? `${card.code} · ${card.episodeName}` : card.code) : null);
</script>

{#if card}
  <div class="card" data-continue={card.titleId}>
    <a class="link" href={`/assistir/${card.playableId}`}>
      <span class="media">
        {#if card.image && !broken}
          <img src={card.image} alt="" loading="lazy" draggable="false" onerror={() => (broken = true)} />
        {:else}
          <span class="fallback" aria-hidden="true">{card.name}</span>
        {/if}
        <span class="play" aria-hidden="true"><Icon name="play" size={22} /></span>
        <WatchBar ratio={card.ratio} />
      </span>
      <span class="name"><span class="visually-hidden">{card.mode === 'next' ? 'Assistir ' : 'Continuar '}</span>{card.name}</span>
      {#if sub}<span class="sub">{sub}</span>{/if}
      <span class="left">{card.remaining ?? (card.mode === 'next' ? 'Próximo episódio' : '')}</span>
    </a>
    <div class="actions">
      <button type="button" onclick={onseen}><Icon name="check" size={18} />Marcar como visto<span class="visually-hidden">: {card.name}</span></button>
      <button type="button" onclick={onhide}><Icon name="close" size={18} />Tirar da lista<span class="visually-hidden">: {card.name}</span></button>
    </div>
  </div>
{:else}
  <div class="card" aria-hidden="true">
    <div class="media sk"><Skeleton height="100%" radius="var(--radius)" /></div>
    <div class="sk-text"><Skeleton width="70%" height="1.2em" /><Skeleton width="50%" height="1em" /></div>
  </div>
{/if}

<style>
  /* cartões de filme e de série têm linhas de texto diferentes: as ações descem juntas para o pé */
  .card {
    display: grid;
    grid-template-rows: 1fr auto;
    height: 100%;
    gap: 4px;
  }
  .link {
    display: grid;
    align-content: start;
    gap: 2px;
    border-radius: var(--radius);
    text-decoration: none;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
  }
  .link:focus-visible {
    outline: none;
  }
  .media {
    position: relative;
    display: block;
    aspect-ratio: 16 / 9;
    margin-bottom: 6px;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    transition:
      transform 0.2s var(--ease),
      box-shadow 0.2s var(--ease);
  }
  .media.sk {
    box-shadow: none;
  }
  .link:hover .media,
  .link:focus-visible .media {
    transform: scale(1.03);
    box-shadow: var(--shadow-float);
  }
  .link:focus-visible .media {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 12px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    text-wrap: balance;
  }
  .play {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--text);
    background: radial-gradient(circle at center, color-mix(in srgb, var(--bg) 62%, transparent) 0 24px, transparent 25px);
    opacity: 0;
    transform: scale(0.85);
    transition:
      opacity 0.18s var(--ease),
      transform 0.18s var(--ease);
  }
  .link:hover .play,
  .link:focus-visible .play {
    opacity: 1;
    transform: scale(1);
  }
  .name {
    overflow: hidden;
    font-size: var(--text-md);
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub,
  .left {
    overflow: hidden;
    color: var(--muted);
    font-size: var(--text-ui);
    line-height: 1.35;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .left:empty {
    display: none;
  }
  /* as ações ficam à vista: no toque não há passar o mouse, e o teclado chega nelas pela ordem natural */
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0 4px;
    margin-left: -10px;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: var(--tap);
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    transition: color 0.15s var(--ease);
  }
  button:hover {
    color: var(--text);
    background: color-mix(in srgb, var(--text) 8%, transparent);
  }
  .sk-text {
    display: grid;
    gap: 8px;
  }
  @media (prefers-reduced-motion: reduce) {
    .media,
    .play {
      transition: none;
    }
    .link:hover .media,
    .link:focus-visible .media {
      transform: none;
    }
  }
</style>
