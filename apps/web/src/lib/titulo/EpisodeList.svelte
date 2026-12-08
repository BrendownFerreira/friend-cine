<script lang="ts">
  import type { EpisodeListItem } from '@friend-cine/shared';
  import EpisodeCard from './EpisodeCard.svelte';

  type Props = { episodes: EpisodeListItem[]; runtime: number | null; titleId?: number };
  let { episodes, runtime, titleId }: Props = $props();
</script>

<ol class="grid">
  {#each episodes as e (e.id)}
    <EpisodeCard episode={e} {runtime} {titleId} />
  {/each}
</ol>

<style>
  /* lista no celular (miniatura ao lado, resumo embaixo, como nos serviços de streaming); da tablet em diante, quantos
     cards de ~250px couberem */
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  @media (min-width: 560px) {
    .grid {
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 28px 20px;
    }
  }
</style>
