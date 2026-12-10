<script lang="ts">
  import type { PlayableDetailSchema } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import type { z } from 'zod';
  import { ApiClientError, apiCall } from '../api';
  import ErrorState from '../ui/ErrorState.svelte';
  import Skeleton from '../ui/Skeleton.svelte';
  import AudioTracks from './AudioTracks.svelte';
  import ReplaceOriginal from './ReplaceOriginal.svelte';
  import Section from './Section.svelte';
  import SourcesInfo from './SourcesInfo.svelte';
  import SubtitleTracks from './SubtitleTracks.svelte';
  import { applyTrackUpdate } from './tracks';
  import VersionSlots from './VersionSlots.svelte';

  type Detail = z.infer<typeof PlayableDetailSchema>;
  /** `onchanged`: depois de uma mudança nos arquivos (envio, troca da original, origem removida); a página relê o que depende deles. */
  type Props = { playableId: number; onchanged?: () => void };
  let { playableId, onchanged }: Props = $props();

  let detail = $state<Detail | null>(null);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let error = $state('');
  let attempt = $state(0);
  let seq = 0;

  $effect(() => {
    const id = playableId;
    void attempt;
    untrack(() => {
      detail = null;
      void load(id);
    });
  });
  // recarga silenciosa mantém a tela como está enquanto busca (depois de envio ou de apagar)
  async function load(id: number, silent = false) {
    const mine = ++seq;
    if (!silent) status = 'loading';
    try {
      const d = await apiCall('getPlayable', { params: { id } });
      if (mine !== seq) return;
      detail = d;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      if (silent && detail) return;
      error = e instanceof ApiClientError ? e.message : 'Algo deu errado';
      status = 'error';
    }
  }
  const reload = () => {
    onchanged?.();
    return load(playableId, true);
  };
</script>

{#if status === 'loading'}
  <div class="sk" aria-busy="true"><Skeleton height="220px" /><Skeleton height="160px" /></div>
{:else if status === 'error'}
  <ErrorState message={error} onretry={() => attempt++} />
{:else if detail}
  <div class="stack">
    <Section id="versoes" title="Versões" hint="Cada posição é uma qualidade que a sala pode usar. Ative as que quiser gerar ou envie um arquivo próprio.">
      <VersionSlots {playableId} versions={detail.versions} activeJobs={detail.activeJobs} onversion={(v) => detail && (detail.versions = detail.versions.map((x) => (x.id === v.id ? v : x)))} onreload={reload} />
    </Section>
    <Section id="audios" title="Áudios" hint="Só uma faixa é a padrão. O rótulo aparece no seletor do player.">
      <AudioTracks tracks={detail.audioTracks} onupdate={(t) => detail && (detail.audioTracks = applyTrackUpdate(detail.audioTracks, t))} />
    </Section>
    <Section id="legendas" title="Legendas" hint="Forçada toca sozinha, só com as falas em outra língua. Envie um .srt ou .vtt se faltar alguma.">
      <SubtitleTracks
        tracks={detail.subtitleTracks}
        sources={detail.sources}
        onupdate={(t) => detail && (detail.subtitleTracks = applyTrackUpdate(detail.subtitleTracks, t))}
        onadd={(t) => detail && (detail.subtitleTracks = [...detail.subtitleTracks, t])}
        onremove={(id) => detail && (detail.subtitleTracks = detail.subtitleTracks.filter((x) => x.id !== id))}
      />
    </Section>
    <Section id="origem" title="Arquivos de origem">
      <SourcesInfo sources={detail.sources} subtitleTracks={detail.subtitleTracks} activeJobs={detail.activeJobs} onreload={reload} />
      <ReplaceOriginal {playableId} onreload={reload} />
    </Section>
  </div>
{/if}

<style>
  .stack,
  .sk {
    display: grid;
    gap: 16px;
  }
  /* coluna larga: Versões de um lado, faixas e arquivos do outro; a sobra de altura vai para a última linha */
  @container editor (min-width: 1150px) {
    .stack {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: auto auto 1fr;
      align-items: start;
    }
    .stack > :global(:first-child) {
      grid-row: span 3;
    }
  }
</style>
