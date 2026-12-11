<script lang="ts">
  import type { Room } from '@friend-cine/shared';
  import { page } from '$app/state';
  import { ApiClientError, apiCall } from '../../lib/api';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';
  import Icon from '../../lib/ui/Icon.svelte';
  import Skeleton from '../../lib/ui/Skeleton.svelte';

  let rooms = $state<Room[] | null>(null);
  let broken = $state<string[]>([]);
  let error = $state('');
  let attempt = $state(0);

  const notices: Record<string, string> = { encerrada: 'A sala foi encerrada.', vazia: 'A sala ficou vazia e foi encerrada.', apagado: 'O vídeo da sala foi apagado.' };
  const notice = $derived(notices[page.url.searchParams.get('aviso') ?? ''] ?? '');
  const people = (n: number) => (n === 0 ? 'Sala vazia' : n === 1 ? '1 pessoa' : `${n} pessoas`);

  $effect(() => {
    void attempt;
    rooms = null;
    error = '';
    apiCall('listRooms', { query: { pageSize: 100 } }).then(
      (r) => (rooms = r.items),
      (e) => (error = e instanceof ApiClientError ? e.message : 'Algo deu errado'),
    );
  });
</script>

<svelte:head><title>Salas | Friend Cine</title></svelte:head>

<section class="page-top page-x">
  <header class="head">
    <div>
      <h1>Salas</h1>
      <p class="lead">Entre numa sala aberta ou escolha um título e toque em Assistir junto para abrir a sua.</p>
    </div>
    {#if rooms?.length}<Button icon="play" href="/catalogo">Abrir uma sala</Button>{/if}
  </header>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}

  {#if error}
    <ErrorState message={error} onretry={() => attempt++} />
  {:else if !rooms}
    <ul class="list" aria-busy="true" aria-label="Carregando salas">
      {#each [1, 2, 3] as n (n)}<li><Skeleton height="120px" /></li>{/each}
    </ul>
  {:else if rooms.length === 0}
    <EmptyState illustration="SalaVazia" title="Nenhuma sala aberta" text="Escolha um título e toque em Assistir junto." icon="rooms">
      <Button variant="primary" href="/catalogo">Ir para o catálogo</Button>
    </EmptyState>
  {:else}
    <ul class="list">
      {#each rooms as r (r.id)}
        {@const what = r.episodeLabel ? `${r.titleName}, ${r.episodeLabel}` : r.titleName}
        <li>
          <a class="room" href={`/sala/${encodeURIComponent(r.id)}`}>
            <span class="thumb">
              {#if r.posterUrl && !broken.includes(r.id)}<img src={r.posterUrl} alt="" loading="lazy" draggable="false" onerror={() => (broken = [...broken, r.id])} />{:else}<Icon name="play" size={24} />{/if}
            </span>
            <span class="info">
              <span class="name">{#if r.hasPassword}<Icon name="lock" size={16} />{/if}{r.name}</span>
              <span class="what" title={what}>{what}</span>
              <span class="who"><span class="live" aria-hidden="true"></span>{people(r.memberCount)}{#if r.hasPassword}<span class="pass">Com senha</span>{/if}</span>
            </span>
            <!-- o cartão inteiro é o link; o "Entrar" só sinaliza a ação e acende com o cartão -->
            <span class="enter" aria-hidden="true"><span class="enter-text">Entrar</span><Icon name="chevron-right" size={20} /></span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: 12px 24px;
    margin-bottom: 20px;
  }
  .lead {
    margin-top: 6px;
    color: var(--muted);
    text-wrap: pretty;
  }
  h1 {
    font-size: var(--text-3xl);
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  .notice {
    margin: 0 0 16px;
    padding: 10px 14px;
    border-radius: var(--radius);
    border: 1px solid var(--line);
    background: var(--raised);
  }
  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 460px), 1fr));
    gap: 12px;
    margin: 0;
    padding: 0 0 48px;
    list-style: none;
  }
  .room {
    display: grid;
    grid-template-columns: 80px minmax(0, 1fr) auto;
    align-items: center;
    gap: 16px;
    padding: 12px;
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
    border-color: var(--muted);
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
    gap: 2px;
    min-width: 0;
  }
  .info > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font-size: var(--text-lg);
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  /* o cadeado vem antes do nome para não sumir na reticência de um nome longo */
  .name :global(svg) {
    margin-right: 6px;
    vertical-align: -2px;
    color: var(--muted);
  }
  .live {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ok);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent);
  }
  .what,
  .who {
    color: var(--muted);
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }
  .pass {
    margin-left: 6px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    font-size: var(--text-sm);
  }
  /* sinal discreto; o âmbar fica para o cartão que está sob o dedo ou o foco */
  .enter {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: 36px;
    padding: 0 8px 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    color: var(--text);
    font-weight: 700;
    transition:
      background-color 0.15s var(--ease),
      border-color 0.15s var(--ease),
      color 0.15s var(--ease);
  }
  .room:hover .enter,
  .room:focus-visible .enter {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  @media (max-width: 479px) {
    .room {
      grid-template-columns: 72px minmax(0, 1fr) auto;
      gap: 12px;
    }
    /* no celular basta a seta: o cartão todo é o alvo */
    .enter {
      padding: 0 6px;
      border-color: transparent;
      color: var(--muted);
    }
    .enter-text {
      display: none;
    }
  }
</style>
