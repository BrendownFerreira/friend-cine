<script lang="ts">
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import { formatBytes, formatDuration } from '../ui/format';
  import type { UploadItem } from './incoming-view';

  type Props = { items: UploadItem[]; onpause: (id: number) => void; onresume: (id: number) => void; oncancel: (id: number) => void; ondismiss: (id: number) => void };
  let { items, onpause, onresume, oncancel, ondismiss }: Props = $props();

  const percent = (u: UploadItem) => (u.size ? Math.min(100, Math.round((u.sent / u.size) * 100)) : 0);
  const eta = (u: UploadItem) => (u.speed > 0 ? formatDuration((u.size - u.sent) / u.speed) : '');
</script>

<ul class="uploads" aria-label="Envios">
  {#each items as u (u.id)}
    <li data-upload class:bad={u.phase === 'error'}>
      <div class="head">
        <span class="name" title={u.name}>{u.name}</span>
        <span class="size">{formatBytes(u.size)}</span>
      </div>
      <progress max="100" value={u.phase === 'done' ? 100 : percent(u)} aria-label={`Envio de ${u.name}, ${percent(u)}%`}></progress>
      <div class="foot">
        <p class="state" role={u.phase === 'error' ? 'alert' : undefined}>
          {#if u.phase === 'done'}
            <Icon name="check" size={16} /> Enviado
          {:else if u.phase === 'error'}
            {u.message}
          {:else if u.phase === 'paused'}
            Pausado em {percent(u)}%
          {:else}
            {percent(u)}%, {formatBytes(u.sent)} de {formatBytes(u.size)}
            {#if u.speed > 0}<span class="rate">{formatBytes(u.speed)}/s</span><span class="rate">faltam {eta(u)}</span>{/if}
          {/if}
        </p>
        <div class="acts">
          {#if u.phase === 'sending'}
            <Button variant="ghost" icon="pause" aria-label={`Pausar o envio de ${u.name}`} onclick={() => onpause(u.id)}>Pausar</Button>
          {:else if u.phase === 'paused' || u.phase === 'error'}
            <Button variant="ghost" icon={u.phase === 'error' ? 'refresh' : 'play'} aria-label={`${u.phase === 'error' ? 'Tentar de novo' : 'Retomar'} o envio de ${u.name}`} onclick={() => onresume(u.id)}>{u.phase === 'error' ? 'Tentar de novo' : 'Retomar'}</Button>
          {/if}
          {#if u.phase === 'done' || u.phase === 'error'}
            <Button variant="ghost" icon="close" aria-label={`Dispensar ${u.name}`} onclick={() => ondismiss(u.id)}>Dispensar</Button>
          {:else}
            <Button variant="ghost" icon="close" aria-label={`Cancelar o envio de ${u.name}`} onclick={() => oncancel(u.id)}>Cancelar</Button>
          {/if}
        </div>
      </div>
    </li>
  {/each}
</ul>

<style>
  .uploads {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 10px;
    padding: 16px 20px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  li.bad {
    border-color: color-mix(in srgb, var(--bad) 50%, var(--line));
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .size,
  .state {
    color: var(--muted);
    font-size: var(--text-ui);
    font-variant-numeric: tabular-nums;
  }
  .size {
    flex: none;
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
  .state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
  }
  .bad .state {
    color: var(--bad);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-left: auto;
  }
</style>
