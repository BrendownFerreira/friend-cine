<script lang="ts">
  import type { TitleDetail } from '@friend-cine/shared';
  import { personHref } from '../catalogo/filters';
  import Icon from '../ui/Icon.svelte';
  import PersonPhoto from '../ui/PersonPhoto.svelte';

  // faixa do elenco no jeito do TitleRail (rolagem lateral, setas só no mouse); cada pessoa abre o catálogo filtrado por ela
  type Props = { cast: TitleDetail['credits']['cast'] };
  let { cast }: Props = $props();
  const people = $derived(cast.slice(0, 20));

  let track: HTMLUListElement | undefined = $state();
  let atStart = $state(true);
  let atEnd = $state(false);
  function update() {
    if (!track) return;
    atStart = track.scrollLeft <= 4;
    atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
  }
  $effect(() => {
    void people.length;
    update();
  });
  const page = (dir: 1 | -1) => track?.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: 'smooth' });
</script>

{#if people.length}
  <section class="cast" aria-labelledby="elenco">
    <h2 id="elenco" class="page-x">Elenco</h2>
    <div class="frame">
      <ul class="track page-x" bind:this={track} onscroll={update}>
        {#each people as p, i (`${p.id}-${i}`)}
          <li>
            <a class="person" href={personHref(p.id)}>
              <PersonPhoto name={p.name} photoUrl={p.photoUrl} size={88} />
              <span class="name">{p.name}</span>
              {#if p.character}<span class="character"><span class="visually-hidden">como</span> {p.character}</span>{/if}
            </a>
          </li>
        {/each}
      </ul>
      <!-- setas só para mouse: teclado e controle remoto andam pelas pessoas -->
      <button class="nav prev" class:hidden={atStart} tabindex="-1" aria-hidden="true" onclick={() => page(-1)}><Icon name="chevron-left" size={28} /></button>
      <button class="nav next" class:hidden={atEnd} tabindex="-1" aria-hidden="true" onclick={() => page(1)}><Icon name="chevron-right" size={28} /></button>
    </div>
  </section>
{/if}

<style>
  .cast {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  h2 {
    font-size: var(--text-lg);
    letter-spacing: -0.015em;
  }
  .frame {
    position: relative;
  }
  .track {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 112px;
    gap: 4px;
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
  /* relative: o "como" escondido (absolute) fica preso no item; sem isso escapa da rolagem e alarga a página */
  li {
    position: relative;
    scroll-snap-align: start;
  }
  .person {
    display: grid;
    justify-items: center;
    align-content: start;
    gap: 2px;
    height: 100%;
    min-height: var(--tap);
    padding: 6px 4px 8px;
    border-radius: var(--radius);
    color: var(--text);
    text-align: center;
    text-decoration: none;
  }
  .person :global(.photo) {
    margin-bottom: 6px;
    transition:
      box-shadow 0.2s var(--ease),
      border-color 0.2s var(--ease);
  }
  /* o anel vai na foto: o contorno do link seria cortado pela rolagem da faixa */
  .person:focus-visible {
    outline: none;
  }
  .person:focus-visible :global(.photo) {
    box-shadow: var(--focus-ring);
  }
  .person:hover :global(.photo) {
    border-color: var(--muted);
  }
  .name {
    font-size: var(--text-ui);
    font-weight: 600;
    line-height: 1.25;
    text-underline-offset: 3px;
  }
  .person:hover .name,
  .person:focus-visible .name {
    text-decoration: underline;
  }
  .name,
  .character {
    display: -webkit-box;
    max-width: 100%;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }
  .character {
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.3;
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
    background: linear-gradient(to right, color-mix(in srgb, var(--bg) 90%, transparent), transparent);
  }
  .next {
    right: 0;
    background: linear-gradient(to left, color-mix(in srgb, var(--bg) 90%, transparent), transparent);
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
  @media (min-width: 720px) {
    .track {
      grid-auto-columns: 128px;
      gap: 8px;
    }
  }
  :global(:root[data-tv]) h2 {
    font-size: var(--text-xl);
  }
</style>
