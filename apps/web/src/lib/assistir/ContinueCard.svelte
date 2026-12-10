<script lang="ts">
  import { tick } from 'svelte';
  import { cubicOut } from 'svelte/easing';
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

  // menu das ações: mesmo contrato do Select (camada de navegação, fecha por fora, por Voltar e ao perder o foco)
  let open = $state(false);
  let root: HTMLElement | undefined = $state();
  let trigger: HTMLButtonElement | undefined = $state();
  let menu: HTMLElement | undefined = $state();
  async function show() {
    open = true;
    await tick();
    menu?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }
  function close(refocus = true) {
    open = false;
    if (refocus) trigger?.focus({ preventScroll: true });
  }
  // a ação tira o cartão da faixa: quem decide o foco depois é a faixa, não o botão que some
  function act(fn?: () => void) {
    open = false;
    fn?.();
  }
  $effect(() => {
    const layer = menu;
    if (!layer) return;
    const back = () => close();
    layer.addEventListener('nav:close', back);
    return () => layer.removeEventListener('nav:close', back);
  });
  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => root && !root.contains(e.target as Node) && close(false);
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  });

  // o menu abre a partir dos três pontos: um círculo que cresce do canto; quem pede menos movimento recebe só o esmaecer
  function unfold(_node: Element, { duration }: { duration: number }) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return { duration: calm ? 100 : duration, easing: cubicOut, css: (t: number) => `clip-path: circle(${calm ? 150 : t * 150}% at calc(100% - 18px) 0); opacity: ${Math.min(1, t * 2.5)}` };
  }
  const sub = $derived(card?.code ? (card.episodeName ? `${card.code} · ${card.episodeName}` : card.code) : null);
</script>

{#if card}
  <div class="card" class:open data-continue={card.titleId} bind:this={root} onfocusout={(e) => open && !root?.contains(e.relatedTarget as Node | null) && close(false)}>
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
    <button bind:this={trigger} type="button" class="more" aria-haspopup="menu" aria-expanded={open} aria-label={`Mais opções: ${card.name}`} onclick={() => (open ? close() : show())}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>
    </button>
    {#if open}
      <div class="pop">
        <div class="sheet" in:unfold={{ duration: 260 }} out:unfold={{ duration: 140 }} role="menu" aria-label={`Opções de ${card.name}`} data-nav-layer bind:this={menu} tabindex="-1">
          <button type="button" role="menuitem" style="--i: 0" onclick={() => act(onseen)}><Icon name="check" size={18} /><span>Marcar como visto</span></button>
          <button type="button" role="menuitem" style="--i: 1" onclick={() => act(onhide)}><Icon name="close" size={18} /><span>Tirar da lista</span></button>
        </div>
      </div>
    {/if}
  </div>
{:else}
  <div class="card" aria-hidden="true">
    <div class="media sk"><Skeleton height="100%" radius="var(--radius)" /></div>
    <div class="sk-text"><Skeleton width="70%" height="1.2em" /><Skeleton width="50%" height="1em" /></div>
  </div>
{/if}

<style>
  .card {
    position: relative;
    height: 100%;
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
      box-shadow 0.2s var(--ease),
      filter 0.2s var(--ease);
  }
  .media.sk {
    box-shadow: none;
  }
  /* o hover é do cartão: o ponteiro sobre os três pontos não solta a miniatura */
  .card:hover .media,
  .card.open .media,
  .link:focus-visible .media {
    transform: scale(1.03);
    box-shadow: var(--shadow-float);
  }
  /* menu aberto: a miniatura recua e o menu fica na frente */
  .card.open .media {
    filter: brightness(0.5) saturate(0.8);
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
  .card:hover:not(.open, :has(.more:hover)) .play,
  .card:not(.open) .link:focus-visible .play {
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
  /* três pontos no canto da miniatura: sempre à vista no toque; com mouse, aparecem com o cartão e ficam enquanto o menu está aberto */
  .more {
    position: absolute;
    z-index: 2;
    top: 8px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--bg) 68%, transparent);
    -webkit-backdrop-filter: blur(8px);
    backdrop-filter: blur(8px);
    color: var(--text);
    cursor: pointer;
    transition:
      opacity 0.18s var(--ease),
      background-color 0.18s var(--ease),
      color 0.18s var(--ease);
  }
  /* a área de toque passa do desenho: 44px sem engordar o botão sobre a imagem */
  .more::after {
    content: '';
    position: absolute;
    inset: -4px;
  }
  .more svg {
    transition: transform 0.26s var(--ease);
  }
  .more:hover {
    background: color-mix(in srgb, var(--bg) 88%, transparent);
  }
  .more:hover svg {
    transform: scale(1.15);
  }
  .more:active svg {
    transform: scale(0.9);
  }
  .more[aria-expanded='true'] {
    background: var(--text);
    color: var(--bg);
  }
  .more[aria-expanded='true'] svg {
    transform: rotate(90deg);
  }
  .more:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  @media (hover: hover) {
    .more {
      opacity: 0;
    }
    .card:hover .more,
    .more:focus-visible,
    .more[aria-expanded='true'] {
      opacity: 1;
    }
  }
  /* a sombra fica na casca (drop-shadow acompanha o recorte); a folha é recortada num círculo que nasce nos três pontos */
  .pop {
    position: absolute;
    z-index: var(--z-menu);
    top: 50px;
    right: 8px;
    filter: drop-shadow(0 10px 18px rgb(0 0 0 / 0.5));
  }
  .sheet {
    display: grid;
    min-width: 208px;
    padding: 6px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
    outline: none;
  }
  .sheet button {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    padding: 0 14px 0 10px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font-size: var(--text-ui);
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.15s var(--ease);
    animation: item 0.28s var(--ease) backwards;
    animation-delay: calc(var(--i) * 45ms + 50ms);
  }
  .sheet button :global(svg) {
    color: var(--muted);
    transition:
      color 0.15s var(--ease),
      transform 0.2s var(--ease);
  }
  .sheet button:hover {
    background: var(--raised);
  }
  .sheet button:hover :global(svg) {
    color: var(--accent);
    transform: scale(1.15);
  }
  .sheet button:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: -3px;
  }
  @keyframes item {
    from {
      opacity: 0;
      transform: translate(8px, -6px);
    }
  }
  .sk-text {
    display: grid;
    gap: 8px;
  }
  @media (prefers-reduced-motion: reduce) {
    .media,
    .play,
    .more svg,
    .sheet button :global(svg) {
      transition: none;
    }
    .card:hover .media,
    .card.open .media,
    .link:focus-visible .media,
    .more svg,
    .sheet button:hover :global(svg) {
      transform: none;
    }
    .sheet button {
      animation: none;
    }
  }
</style>
