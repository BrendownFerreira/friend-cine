<script lang="ts">
  import { IMDB_INVALID, parseImdbId, type Torrent } from '@friend-cine/shared';
  import { matchLabel, resolveImdb } from '../entrada/imdb';
  import { SvelteSet } from 'svelte/reactivity';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { formatBytes, formatDuration } from '../ui/format';
  import FileTree from './FileTree.svelte';
  import { chosenTotal, defaultChosen, dismissNote, fileTree, footerText, shouldSeedChoice, startBlock, stateLabel, type Disk } from './torrent-view';

  type Props = {
    torrent: Torrent;
    disk: Disk | null;
    busy: boolean;
    /** erro da última ação neste torrent (inclusive o 507 do "Baixar") */
    error: string;
    /** `imdbId`: o id do IMDb digitado, já normalizado; o servidor o resolve e recusa o início se não resolver */
    onstart: (fileIds: number[], imdbId?: string) => void;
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
    if (shouldSeedChoice(t.state, t.files, seeded)) {
      seeded = true;
      for (const id of defaultChosen(t.files)) picked.add(id);
    }
  });

  const tree = $derived(fileTree(t.files));
  const total = $derived(chosenTotal(t.files, picked));
  // id do IMDb opcional: texto sem id bloqueia o "Baixar" (seria ignorado sem a pessoa saber)
  let imdbText = $state('');
  let imdbNote = $state<{ text: string; bad: boolean } | null>(null);
  const typedId = $derived(imdbText.trim() ? parseImdbId(imdbText) : undefined);
  async function checkImdb() {
    const text = imdbText.trim();
    if (!text) return void (imdbNote = null);
    const r = await resolveImdb(text);
    if (imdbText.trim() !== text) return; // mudou durante a busca
    imdbNote = r.ok ? { text: matchLabel(r.match), bad: false } : { text: r.message, bad: true };
  }
  const block = $derived(
    picked.size === 0 ? 'Marque ao menos um arquivo para baixar.' : typedId === null ? IMDB_INVALID : startBlock(disk, total),
  );
  const pct = $derived(t.chosenSize ? Math.min(100, Math.round((t.downloaded / t.chosenSize) * 100)) : 0);
  const label = $derived(stateLabel(t, now));
  const progressing = $derived(t.state === 'queued' || t.state === 'downloading' || t.state === 'paused');
  const final = $derived(t.state === 'done' || t.state === 'failed' || t.state === 'canceled');

  // desabilitado por aria-disabled: o botão segue focável e o motivo, lido
  const start = () => !block && onstart([...picked], typedId ?? undefined);
</script>

<article class="card" class:bad={t.state === 'failed' || !!error} class:ask={t.state === 'choosing'} data-torrent={t.id} aria-label={t.name}>
  <header>
    <h3 title={t.name}>{t.name}</h3>
    {#if progressing}
      <span class="pct" aria-hidden="true">{pct}%</span>
    {:else}
      <span class="origin">{t.origin === 'magnet' ? 'Link magnético' : 'Arquivo .torrent'}</span>
    {/if}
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
    <div class="imdb">
      <label for="{uid}-imdb">Id do IMDb (opcional)</label>
      <input id="{uid}-imdb" bind:value={imdbText} maxlength="300" autocomplete="off" spellcheck="false" placeholder="tt1234567 ou o endereço da página" aria-describedby="{uid}-imdb-h"
        oninput={() => (imdbNote = null)} onblur={checkImdb} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), void checkImdb())} />
      <p id="{uid}-imdb-h" class="why" class:bad={imdbNote?.bad} role="status">{imdbNote?.text ?? 'Com o id do título, os vídeos chegam à fila já identificados.'}</p>
    </div>
    <div class="foot">
      <p class="totals">{footerText(total, disk)}</p>
      <div class="acts">
        <Button variant="ghost" icon="close" aria-label={`Cancelar ${t.name}`} onclick={() => onaction('cancel')}>Cancelar</Button>
        <Button variant="primary" icon="upload" loading={busy} aria-disabled={block ? 'true' : undefined} aria-describedby={block ? `${uid}-why` : undefined} onclick={start}>Baixar</Button>
      </div>
    </div>
    {#if block}<p id="{uid}-why" class="why" class:bad={picked.size > 0}>{block}</p>{/if}
  {:else if progressing}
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
      {#if dismissNote(t.state)}<p class="meta">{dismissNote(t.state)}</p>{:else}<span></span>{/if}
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
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  /* esperando a escolha dos arquivos: a única decisão do cartão, por isso o tom de destaque */
  .card.ask {
    border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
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
    font-size: var(--text-md);
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .origin,
  .state,
  .meta,
  .totals {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .origin {
    flex: none;
  }
  .pct {
    flex: none;
    font-size: var(--text-xl);
    font-weight: 800;
    line-height: 1;
    font-variant-numeric: tabular-nums;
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
    border-radius: var(--radius-pill);
    background: var(--raised);
    accent-color: var(--accent);
    appearance: none;
  }
  progress::-webkit-progress-bar {
    border-radius: var(--radius-pill);
    background: var(--raised);
  }
  progress::-webkit-progress-value {
    border-radius: var(--radius-pill);
    background: var(--accent);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
  }
  .meta {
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
  .imdb {
    display: grid;
    gap: 6px;
    max-width: 560px;
  }
  .imdb label {
    font-size: var(--text-ui);
    font-weight: 600;
  }
  .imdb input {
    min-width: 0;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .imdb input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .why {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .why.bad,
  .err {
    color: var(--bad);
  }
</style>
