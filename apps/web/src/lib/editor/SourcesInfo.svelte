<script lang="ts">
  import type { Job, PlayableDetailSchema } from '@friend-cine/shared';
  import type { z } from 'zod';
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import { formatBytes, formatDuration } from '../ui/format';
  import Confirm from './Confirm.svelte';
  import { uploadedSubtitlesNote } from './tracks';

  type Source = z.infer<typeof PlayableDetailSchema>['sources'][number];
  type Props = { sources: Source[]; subtitleTracks: { sourceId: number; streamIndex: number | null }[]; activeJobs: Job[]; onreload: () => void };
  let { sources, subtitleTracks, activeJobs, onreload }: Props = $props();

  let asking = $state<Source | null>(null);
  let busy = $state(false);
  let error = $state<{ id: number; text: string } | null>(null);

  const queued = (s: Source) => activeJobs.some((j) => (j.kind === 'thumbnails' || j.kind === 'preview') && j.targetType === 'source' && j.targetId === s.id);

  async function refresh(s: Source) {
    busy = true;
    error = null;
    try {
      await apiCall('refreshThumbnails', { params: { id: s.id } });
      onreload();
    } catch (e) {
      error = { id: s.id, text: e instanceof ApiClientError ? e.message : 'Não foi possível refazer as miniaturas.' };
    } finally {
      busy = false;
    }
  }

  async function remove(s: Source) {
    asking = null;
    busy = true;
    error = null;
    try {
      await apiCall('deleteSource', { params: { id: s.id } });
      onreload();
    } catch (e) {
      error = { id: s.id, text: e instanceof ApiClientError ? e.message : 'Não foi possível apagar.' };
    } finally {
      busy = false;
    }
  }
</script>

<ul>
  {#each sources as s (s.id)}
    <li data-source-row={s.id}>
      <div class="head">
        <h3>{s.role === 'original' ? 'Arquivo original' : `Arquivo próprio, ${s.slot}`}</h3>
        {#if s.probe != null || s.width !== null}
          <Button type="button" variant="ghost" disabled={busy || queued(s)} onclick={() => refresh(s)}>{queued(s) ? 'Na fila…' : 'Refazer miniaturas e prévia'}</Button>
        {/if}
        {#if s.role === 'custom'}
          <Button type="button" variant="ghost" disabled={busy} onclick={() => (asking = s)}>Apagar</Button>
        {/if}
      </div>
      <dl>
        <div><dt>Codec</dt><dd>{s.videoCodec ?? 'desconhecido'}</dd></div>
        <div><dt>Resolução</dt><dd>{s.width && s.height ? `${s.width}×${s.height}` : 'desconhecida'}{s.hdr ? ', HDR' : ''}</dd></div>
        <div><dt>Tamanho</dt><dd>{formatBytes(s.size)}</dd></div>
        <div><dt>Duração</dt><dd>{s.duration ? formatDuration(s.duration) : 'desconhecida'}</dd></div>
      </dl>
      {#if error?.id === s.id}<p class="err" role="alert">{error.text}</p>{/if}
    </li>
  {/each}
</ul>

<Confirm
  open={asking !== null}
  title="Apagar este arquivo?"
  text={asking ? `O arquivo próprio de ${asking.slot} (${formatBytes(asking.size)}) será apagado e a versão feita a partir dele sai do ar.${uploadedSubtitlesNote(subtitleTracks, asking.id)} Isso não pode ser desfeito.` : ''}
  confirmLabel="Apagar arquivo"
  danger
  onconfirm={() => asking && remove(asking)}
  oncancel={() => (asking = null)}
/>

<style>
  ul {
    display: grid;
    gap: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 8px;
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  h3 {
    font-size: var(--text-md);
  }
  dl {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 16px;
    margin: 0;
  }
  dl div {
    display: grid;
  }
  dt {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .err {
    color: var(--bad);
    font-size: 0.9375rem;
  }
  @media (min-width: 720px) {
    dl {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
</style>
