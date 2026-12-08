<script lang="ts">
  import type { SubtitleTrack } from '@friend-cine/shared';
  import { ApiClientError, apiCall } from '../api';
  import Confirm from './Confirm.svelte';
  import LooseSubtitlePicker from './LooseSubtitlePicker.svelte';
  import SubtitleUpload from './SubtitleUpload.svelte';
  import TrackRow from './TrackRow.svelte';

  type Props = {
    tracks: SubtitleTrack[];
    sources: { id: number; role: 'original' | 'custom'; slot: string | null }[];
    onupdate: (t: SubtitleTrack) => void;
    onadd: (t: SubtitleTrack) => void;
    onremove: (id: number) => void;
  };
  let { tracks, sources, onupdate, onadd, onremove }: Props = $props();

  let asking = $state<SubtitleTrack | null>(null);
  let removing = $state(false);
  let error = $state('');

  async function remove(t: SubtitleTrack) {
    asking = null;
    removing = true;
    error = '';
    try {
      await apiCall('deleteSubtitleTrack', { params: { id: t.id } });
      onremove(t.id);
    } catch (e) {
      error = e instanceof ApiClientError ? e.message : 'Não foi possível apagar a legenda.';
    } finally {
      removing = false;
    }
  }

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
        chip={t.streamIndex === null ? 'Enviada' : undefined}
        meta={[t.format, states[t.state]].filter(Boolean).join(', ')}
        unsupported={t.supported ? undefined : why(t)}
        save={(patch) => apiCall('updateSubtitleTrack', { params: { id: t.id }, body: patch as never })}
        {onupdate}
        actions={t.streamIndex === null ? del : undefined}
      />
    {#snippet del()}
      <button type="button" class="del" disabled={removing} onclick={() => (asking = t)}>Apagar</button>
    {/snippet}
    {/each}
  </ul>
{/if}
{#if error}<p class="err" role="alert">{error}</p>{/if}
<SubtitleUpload {sources} {onadd} />
<LooseSubtitlePicker {sources} {onadd} />
<Confirm
  open={asking !== null}
  title="Apagar esta legenda?"
  text="A legenda enviada sai do vídeo e do player. Não dá para desfazer."
  confirmLabel="Apagar"
  danger
  onconfirm={() => asking && remove(asking)}
  oncancel={() => (asking = null)}
/>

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
  .err {
    margin-top: 8px;
    color: var(--bad);
  }
  .del {
    min-height: var(--tap);
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--bad);
    font-weight: 600;
    cursor: pointer;
  }
  .del:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
