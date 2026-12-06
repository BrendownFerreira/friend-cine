<script lang="ts">
  import { apiCall } from '../../../lib/api';
  import Player from '../../../lib/player/Player.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Spinner from '../../../lib/ui/Spinner.svelte';
  import type { PlayerAdapter } from '../../../lib/sala/sync';

  // Rota provisória para conferir o player; sai quando a Sala existir.
  let adapter = $state<PlayerAdapter>();
  const playable = apiCall('getPlayable', { params: { id: 1 } });
</script>

<svelte:head><title>Player (teste) | Friend Cine</title></svelte:head>

<section class="page-top page-x">
  {#await playable}
    <Spinner label="Carregando" />
  {:then p}
    {@const source = p.sources[0]}
    {#if source}
      <div class="frame">
        <Player src={source.masterUrl} thumbs={source.thumbsUrl} poster={p.title.backdropUrl} title={p.title.name} bind:adapter />
      </div>
    {/if}
  {:catch}
    <ErrorState message="Não foi possível carregar o vídeo de teste." />
  {/await}
</section>

<style>
  /* cabe na altura da janela sem cortar os controles */
  .frame {
    width: min(100%, calc((100dvh - var(--header-h) - 48px) * 16 / 9));
    margin-inline: auto;
  }
</style>
