<script lang="ts">
  import type { SubtitleTrack } from '@friend-cine/shared';
  import { apiCall } from '../api';
  import TrackRow from './TrackRow.svelte';

  type Props = { tracks: SubtitleTrack[]; onupdate: (t: SubtitleTrack) => void };
  let { tracks, onupdate }: Props = $props();

  const states = { queued: 'na fila', processing: 'extraindo', failed: 'falhou', ready: null, unsupported: null } as const;
  const why = (t: SubtitleTrack) => `Não suportada: o formato ${t.format ?? 'desconhecido'} é de imagem e não vira legenda de texto, então não aparece no player.`;
</script>

{#if tracks.length === 0}
  <p class="none">Este vídeo não tem legendas.</p>
{:else}
  <ul>
    {#each tracks as t (t.id)}
      <TrackRow
        track={t}
        forced={t.forced}
        meta={[t.format, states[t.state]].filter(Boolean).join(', ')}
        unsupported={t.supported ? undefined : why(t)}
        save={(patch) => apiCall('updateSubtitleTrack', { params: { id: t.id }, body: patch as never })}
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
