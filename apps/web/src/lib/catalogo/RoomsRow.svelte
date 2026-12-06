<script lang="ts">
  import type { Room } from '@friend-cine/shared';
  import Icon from '../ui/Icon.svelte';

  let { rooms }: { rooms: Room[] } = $props();
  let broken = $state<Record<string, boolean>>({});
  const people = (n: number) => (n === 0 ? 'Sala vazia' : n === 1 ? '1 pessoa' : `${n} pessoas`);
</script>

<section aria-labelledby="salas-abertas">
  <h2 id="salas-abertas">Salas abertas</h2>
  <ul class="row">
    {#each rooms as r (r.id)}
      <li>
        <a class="room" href={`/sala/${r.id}`}>
          <span class="thumb">
            {#if r.posterUrl && !broken[r.id]}
              <img src={r.posterUrl} alt="" loading="lazy" draggable="false" onerror={() => (broken[r.id] = true)} />
            {:else}
              <Icon name="play" size={24} />
            {/if}
          </span>
          <span class="info">
            <span class="room-name">{r.name}</span>
            <span class="what" title={r.titleName}>{r.titleName}</span>
            {#if r.episodeLabel}<span class="ep">{r.episodeLabel}</span>{/if}
            <span class="who"><Icon name="rooms" size={16} />{people(r.memberCount)}</span>
          </span>
          <span class="enter">Entrar</span>
        </a>
      </li>
    {/each}
  </ul>
</section>

<style>
  h2 {
    margin-bottom: 4px;
  }
  .row {
    display: flex;
    gap: 12px;
    margin: 0 calc(var(--gutter) * -1);
    padding: 12px var(--gutter) 16px;
    list-style: none;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scroll-padding-inline: var(--gutter);
    scrollbar-width: none;
  }
  .row::-webkit-scrollbar {
    display: none;
  }
  li {
    flex: 0 0 min(320px, 82vw);
    scroll-snap-align: start;
  }
  .room {
    display: grid;
    grid-template-columns: 76px 1fr;
    grid-template-rows: 1fr auto;
    gap: 4px 14px;
    height: 100%;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
    text-decoration: none;
    transition:
      border-color 0.15s var(--ease),
      background-color 0.15s var(--ease);
  }
  .room:hover {
    background: var(--raised);
    border-color: var(--muted);
  }
  .room:focus-visible {
    outline-offset: 3px;
  }
  .thumb {
    display: grid;
    place-items: center;
    grid-row: 1 / 3;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: 4px;
    background: var(--raised);
    color: var(--muted);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .info {
    display: grid;
    align-content: start;
    gap: 2px;
    min-width: 0;
  }
  .info > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .room-name {
    font-size: var(--text-lg);
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }
  .what,
  .ep {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
    color: var(--muted);
    font-size: 0.9375rem;
  }
  :global(:root[data-tv]) li {
    flex-basis: 560px;
  }
  :global(:root[data-tv]) .room {
    grid-template-columns: 120px 1fr;
    gap: 6px 22px;
    padding: 18px;
  }
  :global(:root[data-tv]) .room-name {
    font-size: var(--text-xl);
  }
  :global(:root[data-tv]) .what,
  :global(:root[data-tv]) .ep,
  :global(:root[data-tv]) .who {
    font-size: 1.125rem;
  }
  .enter {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    align-self: end;
    justify-self: start;
    min-height: var(--tap);
    padding: 0 20px;
    border-radius: var(--radius);
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 700;
  }
</style>
