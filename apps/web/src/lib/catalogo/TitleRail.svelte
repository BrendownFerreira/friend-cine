<script lang="ts" module>
  import type { TitleListItem } from '@friend-cine/shared';

  export type Item = Pick<TitleListItem, 'id' | 'name' | 'posterUrl'> & Partial<Pick<TitleListItem, 'previewUrl' | 'ageRating' | 'ageRatingSource' | 'quality'>> & { note?: string | null; current?: boolean; href?: string };
</script>

<script lang="ts" generics="T extends Item">
  import type { Snippet } from 'svelte';
  import Icon from '../ui/Icon.svelte';
  import PosterCard from './PosterCard.svelte';

  // `base` troca o destino dos cartazes (a CollectionRail usa `/colecao`); `href` no item vale sobre ele (trilho com títulos e coleções).
  // `card` desenha cada item no lugar do cartaz, e `wide` abre colunas para cartões horizontais (a faixa "Continue assistindo")
  type Props = { id: string; title: string; items: T[]; more?: string; base?: string; card?: Snippet<[T]>; wide?: boolean };
  let { id, title, items, more, base = '/titulo', card, wide = false }: Props = $props();

  let track: HTMLUListElement | undefined = $state();
  let atStart = $state(true);
  let atEnd = $state(false);

  function update() {
    if (!track) return;
    atStart = track.scrollLeft <= 4;
    atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
  }
  $effect(() => {
    void items.length;
    update();
  });
  // uma "página" de cartazes por clique, como nos streamings
  const page = (dir: 1 | -1) => track?.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: 'smooth' });
</script>

<section class="rail" aria-labelledby={id}>
  <header class="head page-x">
    <h2 {id}>{title}</h2>
    {#if more}<a class="more" href={more}>Ver tudo<span class="visually-hidden"> em {title}</span></a>{/if}
  </header>
  <div class="frame">
    <ul class="track page-x" class:wide bind:this={track} onscroll={update}>
      {#each items as t (t.href ?? t.id)}
        <li>
          {#if card}{@render card(t)}{:else}<PosterCard href={t.href ?? `${base}/${t.id}`} name={t.name} posterUrl={t.posterUrl} previewUrl={t.previewUrl} note={t.note} current={t.current} ageRating={t.ageRating} ageRatingSource={t.ageRatingSource} quality={t.quality} />{/if}
        </li>
      {/each}
    </ul>
    <!-- setas só para mouse: teclado e controle remoto andam pelos cartões -->
    <button class="nav prev" class:hidden={atStart} tabindex="-1" aria-hidden="true" onclick={() => page(-1)}><Icon name="chevron-left" size={28} /></button>
    <button class="nav next" class:hidden={atEnd} tabindex="-1" aria-hidden="true" onclick={() => page(1)}><Icon name="chevron-right" size={28} /></button>
  </div>
</section>

<style>
  .rail {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
  }
  h2 {
    font-size: var(--text-lg);
    letter-spacing: -0.015em;
  }
  .more {
    flex: none;
    color: var(--muted);
    /* alvo de toque de 44 px sem mexer no desenho: o respiro vertical é devolvido pela margem negativa */
    padding-block: 11px;
    margin-block: -11px;
    font-size: var(--text-ui);
    font-weight: 600;
    text-decoration: none;
    text-underline-offset: 4px;
  }
  .more:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .frame {
    position: relative;
  }
  .track {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: clamp(118px, 30vw, 168px);
    gap: 10px;
    margin: 0;
    padding-top: 4px;
    padding-bottom: 8px;
    list-style: none;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    scroll-padding-inline: var(--gutter-start) var(--gutter-end);
    scrollbar-width: none;
  }
  .track::-webkit-scrollbar {
    display: none;
  }
  li {
    scroll-snap-align: start;
  }
  .nav {
    position: absolute;
    top: 4px;
    bottom: 8px;
    display: none;
    place-items: center;
    width: calc(var(--gutter) + 8px);
    border: 0;
    color: var(--text);
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.2s var(--ease);
  }
  .prev {
    left: 0;
    background: linear-gradient(to right, rgb(10 14 23 / 0.9), transparent);
  }
  .next {
    right: 0;
    background: linear-gradient(to left, rgb(10 14 23 / 0.9), transparent);
  }
  @media (hover: hover) and (min-width: 720px) {
    .nav {
      display: grid;
    }
    .frame:hover .nav:not(.hidden) {
      opacity: 1;
    }
    .nav.hidden {
      pointer-events: none;
    }
  }
  .track.wide {
    grid-auto-columns: clamp(250px, 76vw, 320px);
  }
  @media (min-width: 720px) {
    .track {
      grid-auto-columns: clamp(150px, 12.5vw, 210px);
      gap: 14px;
    }
    .track.wide {
      grid-auto-columns: clamp(300px, 24vw, 400px);
    }
  }
  :global(:root[data-tv]) .track {
    grid-auto-columns: 15vw;
    gap: 1.2vw;
  }
  :global(:root[data-tv]) .track.wide {
    grid-auto-columns: 28vw;
  }
  :global(:root[data-tv]) h2 {
    font-size: var(--text-xl);
  }
</style>
