<script lang="ts">
  import type { EpisodeListItem } from '@friend-cine/shared';
  import EpisodeRow from './EpisodeRow.svelte';

  type Props = { episodes: EpisodeListItem[]; runtime: number | null; onwatch: (episode: EpisodeListItem, trigger: HTMLElement) => void };
  let { episodes, runtime, onwatch }: Props = $props();
</script>

<ol class="list">
  {#each episodes as e (e.id)}
    <EpisodeRow episode={e} {runtime} {onwatch} />
  {/each}
</ol>

<style>
  .list {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
