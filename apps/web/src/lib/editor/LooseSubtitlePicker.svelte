<script lang="ts">
  import type { z } from 'zod';
  import type { LooseSubtitleSchema, SubtitleTrack } from '@friend-cine/shared';
  import { onMount, tick } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import { languageLabel } from '../entrada/subtitle-choice';
  import Button from '../ui/Button.svelte';
  import { formatBytes } from '../ui/format';
  import LanguageSelect from './LanguageSelect.svelte';
  import { languageName } from './tracks';

  type Loose = z.infer<typeof LooseSubtitleSchema>;
  type Source = { id: number; role: 'original' | 'custom'; slot: string | null };
  type Props = { sources: Source[]; onadd: (t: SubtitleTrack) => void };
  let { sources, onadd }: Props = $props();

  const uid = $props.id();
  let items = $state<Loose[]>([]);
  let open = $state(false);
  let looseId = $state<number | null>(null);
  let language = $state<string | null>(null); // null: o idioma da solta
  let label = $state<string | null>(null); // null: acompanha o nome do idioma
  let sourceId = $state<number | null>(null);
  let busy = $state(false);
  let error = $state('');
  let opener: HTMLElement | undefined = $state();

  // sem lista (ou com falha na leitura) o botão nem aparece: a ligação é um atalho, o envio por arquivo continua
  onMount(() => void apiCall('getLooseSubtitles', {}).then((r) => (items = r.items), () => {}));

  const loose = $derived(items.find((l) => l.id === looseId) ?? items[0]);
  const lang = $derived(language ?? (loose && loose.language !== 'und' ? loose.language : 'pt-BR'));
  const shownLabel = $derived(label ?? languageName(lang));
  const chosen = $derived(sourceId !== null && sources.some((s) => s.id === sourceId) ? sourceId : (sources.find((s) => s.role === 'original') ?? sources[0])?.id);

  function reset() {
    open = false;
    looseId = language = label = sourceId = null;
    error = '';
  }
  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (!loose || chosen === undefined || busy) return;
    busy = true;
    error = '';
    try {
      onadd(await apiCall('attachLooseSubtitle', { params: { id: chosen }, body: { looseId: loose.id, language: lang, label: shownLabel.trim() || null } }));
      reset();
      await tick();
      // o formulário (e o botão "Usar") sumiu: o foco volta ao botão que o abriu, se ficou sem lugar
      if (document.activeElement === document.body) opener?.querySelector('button')?.focus({ preventScroll: true });
    } catch (err) {
      error = err instanceof ApiClientError ? err.message : 'Não foi possível usar a legenda.';
    } finally {
      busy = false;
    }
  }
</script>

{#if items.length}
  {#if !open}
    <div class="open" bind:this={opener}><Button type="button" onclick={() => (open = true)}>Usar uma legenda solta</Button></div>
  {:else}
    <form onsubmit={send}>
      <div class="field">
        <label for="{uid}-l">Legenda solta</label>
        <select id="{uid}-l" value={loose?.id} onchange={(e) => ((looseId = Number(e.currentTarget.value)), (language = null), (label = null))}>
          {#each items as l (l.id)}<option value={l.id}>{l.name}, {languageLabel(l.language)}, {formatBytes(l.size)}</option>{/each}
        </select>
      </div>
      <div class="field">
        <label for="{uid}-i">Idioma</label>
        <LanguageSelect id="{uid}-i" value={lang} onchange={(c) => void (language = c)} />
      </div>
      <div class="field">
        <label for="{uid}-r">Rótulo</label>
        <input id="{uid}-r" value={shownLabel} maxlength="60" autocomplete="off" oninput={(e) => (label = e.currentTarget.value)} />
      </div>
      {#if sources.length > 1}
        <div class="field">
          <label for="{uid}-s">Arquivo do vídeo</label>
          <select id="{uid}-s" value={chosen} onchange={(e) => (sourceId = Number(e.currentTarget.value))}>
            {#each sources as s (s.id)}<option value={s.id}>{s.role === 'original' ? 'Original' : `Arquivo próprio, ${s.slot}`}</option>{/each}
          </select>
        </div>
      {/if}
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <div class="act">
        <Button type="submit" variant="primary" loading={busy}>{busy ? 'Ligando…' : 'Usar'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onclick={reset}>Cancelar</Button>
      </div>
    </form>
  {/if}
{/if}

<style>
  form {
    display: grid;
    gap: 12px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .field {
    display: grid;
    gap: 4px;
  }
  label {
    font-weight: 600;
  }
  input,
  select {
    width: 100%;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  input:focus-visible,
  select:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .err {
    color: var(--bad);
  }
  .act,
  .open {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .open {
    padding-top: 8px;
  }
</style>
