<script lang="ts">
  import type { z } from 'zod';
  import type { LooseSubtitleSchema } from '@friend-cine/shared';
  import { onMount, tick } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import Confirm from '../editor/Confirm.svelte';
  import InlineError from '../ui/InlineError.svelte';
  import { formatBytes } from '../ui/format';
  import { focusAfterRemove, languageLabel, withoutGone } from './subtitle-choice';

  type Loose = z.infer<typeof LooseSubtitleSchema>;
  type Props = { onnotice?: (text: string) => void };
  let { onnotice }: Props = $props();

  let items = $state<Loose[]>([]);
  let loadError = $state('');
  let asking = $state<Loose | null>(null);
  let busy = $state(false);
  let error = $state('');
  let list: HTMLUListElement | undefined = $state();

  async function load() {
    try {
      items = (await apiCall('getLooseSubtitles', {})).items;
      loadError = '';
    } catch (e) {
      loadError = e instanceof ApiClientError ? e.message : 'Não foi possível carregar as legendas soltas.';
    }
  }
  onMount(() => void load());

  async function remove(l: Loose) {
    const at = items.findIndex((x) => x.id === l.id);
    asking = null;
    busy = true;
    error = '';
    try {
      await apiCall('deleteLooseSubtitle', { params: { id: l.id } });
      items = items.filter((x) => x.id !== l.id);
      onnotice?.(`Legenda ${l.name} apagada.`);
      busy = false; // foco em botão desabilitado não pega: libera os botões antes de focar
      await tick();
      // o botão que tinha o foco sumiu: o foco vai ao vizinho ou, sem nenhum, ao título da Entrada
      if (document.activeElement === document.body || !document.activeElement) {
        const at2 = focusAfterRemove(items.length, at);
        const next = at2 === null ? null : list?.querySelectorAll<HTMLButtonElement>('[data-apagar]')[at2];
        (next ?? document.getElementById('pendentes'))?.focus({ preventScroll: true });
      }
    } catch (e) {
      error = e instanceof ApiClientError ? e.message : 'Não foi possível apagar a legenda.';
      if (e instanceof ApiClientError) items = withoutGone(items, l.id, e.status);
    } finally {
      busy = false;
    }
  }
</script>

{#if items.length || loadError}
  <section class="block" aria-labelledby="soltas">
    <h2 id="soltas" tabindex="-1">Legendas soltas</h2>
    {#if loadError}
      <InlineError title="Não foi possível carregar as legendas soltas." detail={loadError} onretry={load} />
    {:else}
      <p class="lede">Sobraram de torrents sem vídeo. Dá para ligá-las a um vídeo pelo editor, em Usar uma legenda solta.</p>
      <ul bind:this={list} aria-label="Legendas soltas">
        {#each items as l (l.id)}
          <li>
            <div class="info">
              <p class="name">{l.name}</p>
              <p class="meta">
                <span>{languageLabel(l.language)}</span>
                <span>{formatBytes(l.size)}</span>
                <span>{l.torrentName ? `Do torrent ${l.torrentName}` : 'Sem torrent de origem'}</span>
              </p>
            </div>
            <button type="button" class="del" data-apagar disabled={busy} aria-label={`Apagar ${l.name}`} onclick={() => (asking = l)}>Apagar</button>
          </li>
        {/each}
      </ul>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
    {/if}
  </section>
{/if}

<Confirm
  open={asking !== null}
  title="Apagar esta legenda solta?"
  text="O arquivo sai do servidor. As faixas já ligadas a vídeos continuam onde estão. Não dá para desfazer."
  confirmLabel="Apagar"
  danger
  onconfirm={() => asking && remove(asking)}
  oncancel={() => (asking = null)}
/>

<style>
  .block {
    margin-top: 40px;
  }
  .block h2 {
    margin-bottom: 8px;
    font-size: var(--text-lg);
    font-weight: 800;
  }
  .lede {
    margin-bottom: 16px;
    color: var(--muted);
    font-size: var(--text-ui);
  }
  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px 10px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .info {
    min-width: 0;
  }
  .name {
    overflow-wrap: anywhere;
    font-weight: 700;
    line-height: 1.3;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0 14px;
    margin-top: 2px;
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .del {
    flex: none;
    min-width: var(--tap);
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
  .err {
    margin-top: 8px;
    color: var(--bad);
  }
</style>
