<script lang="ts">
  import type { EpisodeListItem } from '@friend-cine/shared';
  import EpisodeCard from './EpisodeCard.svelte';

  type Props = { episodes: EpisodeListItem[]; runtime: number | null; onwatch: (episode: EpisodeListItem, trigger: HTMLElement) => void };
  let { episodes, runtime, onwatch }: Props = $props();
</script>

<ol class="grid">
  {#each episodes as e (e.id)}
    <EpisodeCard episode={e} {runtime} {onwatch} />
  {/each}
</ol>

<style>
  /* duas colunas no celular; da tablet em diante, quantos cards de ~250px couberem */
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px 12px;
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
