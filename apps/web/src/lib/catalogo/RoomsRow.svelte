<script lang="ts">
  import type { Room } from '@friend-cine/shared';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Skeleton from '../ui/Skeleton.svelte';

  // status: o vazio só vale quando a lista chegou vazia; carregando mostra o esqueleto e erro pede outra tentativa
  type Props = { rooms: Room[]; status?: 'loading' | 'error' | 'ready'; onretry?: () => void };
  let { rooms, status = 'ready', onretry }: Props = $props();
  let broken = $state<Record<string, boolean>>({});
  const people = (n: number) => (n === 0 ? 'Ninguém ainda' : n === 1 ? '1 pessoa assistindo' : `${n} pessoas assistindo`);
</script>

<section class="rooms" aria-labelledby="salas-abertas">
  <header class="head page-x">
    <h2 id="salas-abertas">Salas abertas agora</h2>
    {#if status === 'ready' && rooms.length}<a class="more" href="/salas">Ver todas<span class="visually-hidden"> as salas</span></a>{/if}
  </header>

  {#if status === 'loading'}
    <div class="row sk page-x" aria-hidden="true">
      {#each { length: 3 }, i (i)}<div class="sk-room"><Skeleton height="100%" radius="var(--radius-md)" /></div>{/each}
    </div>
  {:else if status === 'error'}
    <div class="page-x">
      <div class="none failed" role="alert">
        <Icon name="alert" size={22} />
        <span>Não foi possível carregar as salas.</span>
        {#if onretry}<Button variant="ghost" icon="refresh" onclick={onretry}>Tentar de novo</Button>{/if}
      </div>
    </div>
  {:else if rooms.length === 0}
    <div class="page-x">
      <p class="none">
        <Icon name="rooms" size={22} />
        <span>Nenhuma sala aberta. Escolha um título abaixo e toque em <strong>Assistir junto</strong> para chamar os amigos.</span>
      </p>
    </div>
  {:else}
    <ul class="row page-x">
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
              <span class="room-name">{#if r.hasPassword}<Icon name="lock" size={16} />{/if}{r.name}{#if r.hasPassword}<span class="visually-hidden">, com senha</span>{/if}</span>
              <span class="what" title={r.titleName}>{r.titleName}{#if r.episodeLabel}, {r.episodeLabel}{/if}</span>
              <span class="who"><span class="live" aria-hidden="true"></span>{people(r.memberCount)}</span>
            </span>
            <span class="enter">Entrar</span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .rooms {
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
  .none {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px 18px;
    border: 1px dashed var(--line);
    border-radius: var(--radius-md);
    color: var(--muted);
    text-wrap: pretty;
  }
  .none :global(svg) {
    flex: none;
  }
  .failed {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 4px 12px;
    padding-block: 8px;
    border-style: solid;
  }
  /* no celular o botão desce para baixo do texto, alinhado a ele (o ghost tem 20 px de respiro interno) */
  @media (max-width: 719.98px) {
    .failed {
      grid-template-columns: auto minmax(0, 1fr);
      padding-top: 14px;
    }
    .failed :global(.btn) {
      grid-column: 2;
      justify-self: start;
      margin-left: -20px;
    }
  }
  .failed > :global(svg) {
    color: var(--bad);
  }
  .sk {
    overflow: hidden;
  }
  .sk-room {
    height: 118px;
  }
  .none strong {
    color: var(--text);
  }
  .row {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: min(360px, 84vw);
    gap: 12px;
    margin: 0;
    padding-top: 4px;
    padding-bottom: 8px;
    list-style: none;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scroll-padding-inline: var(--gutter-start) var(--gutter-end);
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }
  .row::-webkit-scrollbar {
    display: none;
  }
  li {
    scroll-snap-align: start;
  }
  .room {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr) auto;
    align-items: center;
    gap: 14px;
    height: 100%;
    padding: 10px 14px 10px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
    text-decoration: none;
    transition:
      border-color 0.15s var(--ease),
      background-color 0.15s var(--ease);
  }
  .room:hover {
    background: var(--raised);
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  }
  .room:focus-visible {
    outline-offset: 3px;
  }
  .thumb {
    display: grid;
    place-items: center;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius-xs);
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
    gap: 3px;
    min-width: 0;
  }
  .info > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .room-name {
    font-size: 1.0625rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    line-height: 1.25;
  }
  /* o cadeado vem antes do nome para não sumir na reticência de um nome longo */
  .room-name :global(svg) {
    margin-right: 6px;
    vertical-align: -2px;
    color: var(--muted);
  }
  .what {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .live {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ok);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent);
  }
  .enter {
    display: inline-flex;
    align-items: center;
    min-height: 40px;
    padding: 0 16px;
    border-radius: var(--radius);
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 700;
  }
  :global(:root[data-tv]) .row {
    grid-auto-columns: 34vw;
  }
  :global(:root[data-tv]) .room {
    grid-template-columns: 96px minmax(0, 1fr) auto;
    padding: 14px 20px 14px 14px;
  }
  :global(:root[data-tv]) .room-name {
    font-size: var(--text-xl);
  }
  :global(:root[data-tv]) .what,
  :global(:root[data-tv]) .who {
    font-size: 1.125rem;
  }
</style>
