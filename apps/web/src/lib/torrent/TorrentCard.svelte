<script lang="ts">
  import type { Torrent } from '@friend-cine/shared';
  import { SvelteSet } from 'svelte/reactivity';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { formatBytes, formatDuration } from '../ui/format';
  import FileTree from './FileTree.svelte';
  import { chosenTotal, defaultChosen, fileTree, startBlock, stateLabel, type Disk } from './torrent-view';

  type Props = {
    torrent: Torrent;
    disk: Disk | null;
    busy: boolean;
    /** erro da última ação neste torrent (inclusive o 507 do "Baixar") */
    error: string;
    onstart: (fileIds: number[]) => void;
    onaction: (action: 'pause' | 'resume' | 'cancel' | 'dismiss') => void;
  };
  let { torrent: t, disk, busy, error, onstart, onaction }: Props = $props();

  const uid = $props.id();

  // o aviso de "ninguém compartilhando" depende do relógio: só corre enquanto o torrent busca o conteúdo
  let now = $state(Date.now());
  $effect(() => {
    if (t.state !== 'metadata') return;
    const timer = setInterval(() => (now = Date.now()), 2000);
    return () => clearInterval(timer);
  });

  // a escolha parte do que o torrent já marcou, uma vez, quando os arquivos chegam
  const picked = new SvelteSet<number>();
  let seeded = false;
  $effect.pre(() => {
    if (t.state === 'choosing' && !seeded) {
      seeded = true;
      for (const id of defaultChosen(t.files)) picked.add(id);
    }
  });

  const tree = $derived(fileTree(t.files));
  const total = $derived(chosenTotal(t.files, picked));
  const block = $derived(picked.size === 0 ? 'Marque ao menos um arquivo para baixar.' : startBlock(disk, total));
  const pct = $derived(t.chosenSize ? Math.min(100, Math.round((t.downloaded / t.chosenSize) * 100)) : 0);
  const label = $derived(stateLabel(t, now));
  const final = $derived(t.state === 'delivering' || t.state === 'done' || t.state === 'failed' || t.state === 'canceled');

  // desabilitado por aria-disabled: o botão segue focável e o motivo, lido
  const start = () => !block && onstart([...picked]);
</script>

<article class="card" class:bad={t.state === 'failed' || !!error} data-torrent={t.id} aria-label={t.name}>
  <header>
    <h3 title={t.name}>{t.name}</h3>
    <span class="origin">{t.origin === 'magnet' ? 'Link magnético' : 'Arquivo .torrent'}</span>
  </header>

  <p class="state" role="status">
    {#if t.state === 'metadata'}<Spinner size={18} />
    {:else if t.state === 'done'}<Icon name="check" size={18} />
    {:else if t.state === 'failed'}<Icon name="alert" size={18} />{/if}
    {label}
  </p>

  {#if t.state === 'choosing'}
    <div class="files">
      <FileTree nodes={tree} {picked} label={`Arquivos de ${t.name}`} />
    </div>
    <div class="foot">
      <p class="totals">
        <span>Escolhido: {formatBytes(total)}</span>
        {#if disk?.free != null}<span>Livre no servidor: {formatBytes(disk.free)}</span>{/if}
      </p>
      <div class="acts">
        <Button variant="ghost" icon="close" aria-label={`Cancelar ${t.name}`} onclick={() => onaction('cancel')}>Cancelar</Button>
        <Button variant="primary" icon="upload" loading={busy} aria-disabled={block ? 'true' : undefined} aria-describedby={block ? `${uid}-why` : undefined} onclick={start}>Baixar</Button>
      </div>
    </div>
    {#if block}<p id="{uid}-why" class="why" class:bad={picked.size > 0}>{block}</p>{/if}
  {:else if t.state === 'queued' || t.state === 'downloading' || t.state === 'paused'}
    <progress max="100" value={pct} aria-label={`Download de ${t.name}, ${pct}%`}></progress>
    <div class="foot">
      <p class="meta">
        <span>{pct}%, {formatBytes(t.downloaded)} de {formatBytes(t.chosenSize)}</span>
        {#if t.state === 'downloading'}
          {#if t.rate > 0}<span>{formatBytes(t.rate)}/s</span>{/if}
          {#if t.etaSeconds !== null}<span>faltam {formatDuration(t.etaSeconds)}</span>{/if}
          <span>{t.peers} {t.peers === 1 ? 'par' : 'pares'}</span>
        {/if}
      </p>
      <div class="acts">
        {#if t.state === 'paused'}
          <Button variant="ghost" icon="play" loading={busy} aria-label={`Retomar ${t.name}`} onclick={() => onaction('resume')}>Retomar</Button>
        {:else}
          <Button variant="ghost" icon="pause" loading={busy} aria-label={`Pausar ${t.name}`} onclick={() => onaction('pause')}>Pausar</Button>
        {/if}
        <Button variant="ghost" icon="close" aria-label={`Cancelar ${t.name}`} onclick={() => onaction('cancel')}>Cancelar</Button>
      </div>
    </div>
  {:else if t.state === 'metadata'}
    <div class="foot">
      <span></span>
      <Button variant="ghost" icon="close" aria-label={`Cancelar ${t.name}`} onclick={() => onaction('cancel')}>Cancelar</Button>
    </div>
  {:else if final}
    <div class="foot">
      <span></span>
      <Button variant="ghost" icon="close" loading={busy} aria-label={`Dispensar ${t.name}`} onclick={() => onaction('dismiss')}>Dispensar</Button>
    </div>
  {/if}

  {#if error}<p class="err" role="alert">{error}</p>{/if}
</article>

<style>
  .card {
    display: grid;
    gap: 12px;
    padding: 16px 20px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--surface);
  }
  .card.bad {
    border-color: color-mix(in srgb, var(--bad) 50%, var(--line));
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 16px;
  }
  h3 {
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-md);
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .origin,
  .state,
  .meta,
  .totals {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .origin {
    flex: none;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .bad .state {
    color: var(--bad);
  }
  .files {
    max-height: 320px;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
  }
  progress {
    width: 100%;
    height: 8px;
    border: 0;
    border-radius: 99px;
    background: var(--raised);
    accent-color: var(--accent);
    appearance: none;
  }
  progress::-webkit-progress-bar {
    border-radius: 99px;
    background: var(--raised);
  }
  progress::-webkit-progress-value {
    border-radius: 99px;
    background: var(--accent);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
  }
  .meta,
  .totals {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    font-variant-numeric: tabular-nums;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-left: auto;
  }
  .why {
    color: var(--muted);
    font-size: 0.9375rem;
  }
  .why.bad,
  .err {
    color: var(--bad);
  }
</style>
