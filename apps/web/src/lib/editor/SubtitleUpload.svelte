<script lang="ts">
  import { SUBTITLE_MAX_BYTES, type SubtitleTrack } from '@friend-cine/shared';
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import LanguageSelect from './LanguageSelect.svelte';
  import { decodeSubtitle } from './subtitle-file';
  import { languageName } from './tracks';

  type Source = { id: number; role: 'original' | 'custom'; slot: string | null };
  type Props = { sources: Source[]; onadd: (t: SubtitleTrack) => void };
  let { sources, onadd }: Props = $props();

  const uid = $props.id();
  let open = $state(false);
  let file = $state<File | null>(null);
  let language = $state('pt-BR');
  let label = $state<string | null>(null); // null: acompanha o nome do idioma
  let sourceId = $state<number | null>(null);
  let busy = $state(false);
  let error = $state('');

  const shownLabel = $derived(label ?? languageName(language));
  const chosen = $derived(sourceId !== null && sources.some((s) => s.id === sourceId) ? sourceId : (sources.find((s) => s.role === 'original') ?? sources[0])?.id);

  function reset() {
    open = false;
    file = null;
    language = 'pt-BR';
    label = null;
    sourceId = null;
    error = '';
  }
  function pickFile(e: Event & { currentTarget: HTMLInputElement }) {
    file = e.currentTarget.files?.[0] ?? null;
    error = file && file.size > SUBTITLE_MAX_BYTES ? 'A legenda passa de 2 MB.' : '';
  }
  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (!file || chosen === undefined || busy) return;
    if (file.size > SUBTITLE_MAX_BYTES) return void (error = 'A legenda passa de 2 MB.');
    busy = true;
    error = '';
    try {
      const content = decodeSubtitle(new Uint8Array(await file.arrayBuffer()));
      onadd(await apiCall('addSubtitle', { params: { id: chosen }, body: { filename: file.name, language, label: shownLabel.trim() || null, content } }));
      reset();
    } catch (err) {
      error = err instanceof ApiClientError ? err.message : 'Não foi possível enviar a legenda.';
    } finally {
      busy = false;
    }
  }
</script>

{#if !open}
  <div class="open"><Button type="button" onclick={() => (open = true)}>Enviar legenda</Button></div>
{:else}
  <form onsubmit={send}>
    <div class="field">
      <label for="{uid}-f">Arquivo (.srt ou .vtt)</label>
      <input id="{uid}-f" type="file" accept=".srt,.vtt" required onchange={pickFile} />
    </div>
    <div class="field">
      <label for="{uid}-i">Idioma</label>
      <LanguageSelect id="{uid}-i" value={language} onchange={(c) => void (language = c)} />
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
      <Button type="submit" variant="primary" loading={busy} disabled={!file || !!error}>{busy ? 'Enviando…' : 'Enviar'}</Button>
      <Button type="button" variant="ghost" disabled={busy} onclick={reset}>Cancelar</Button>
    </div>
  </form>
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
  input:not([type='file']),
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
    padding-top: 14px;
  }
</style>
