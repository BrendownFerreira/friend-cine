<script lang="ts">
  import type { AudioTrack } from '@friend-cine/shared';
  import { apiCall } from '../api';
  import TrackRow from './TrackRow.svelte';

  type Props = { tracks: AudioTrack[]; onupdate: (t: AudioTrack) => void };
  let { tracks, onupdate }: Props = $props();

  const channels = (n: number | null) => (n === 6 ? '5.1' : n === 8 ? '7.1' : n === 2 ? 'estéreo' : n === 1 ? 'mono' : n ? `${n} canais` : null);
  const states = { queued: 'na fila', processing: 'processando', failed: 'falhou', ready: null, unsupported: null } as const;
</script>

{#if tracks.length === 0}
  <p class="none">Este vídeo não tem faixas de áudio.</p>
{:else}
  <ul>
    {#each tracks as t (t.id)}
      <TrackRow
        track={t}
        chip={t.isOriginal ? 'Original' : 'Extraído'}
        meta={[t.codec, channels(t.channels), states[t.state]].filter(Boolean).join(', ')}
        save={(patch) => apiCall('updateAudioTrack', { params: { id: t.id }, body: patch as never })}
        {onupdate}
      />
    {/each}
  </ul>
{/if}

<style>
  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .none {
    color: var(--muted);
  }
</style>
