<script lang="ts">
  import Button from '../ui/Button.svelte';

  type Props = {
    name: string;
    subtitle: string;
    sync?: 'ok' | 'adjusting' | null;
    /** quem vê é o dono: mostra o interruptor dos controles */
    owner?: boolean;
    /** escolha do dono: todos controlam */
    controlsOpen?: boolean;
    /** para quem não é o dono: os controles estão com o dono agora */
    locked?: boolean;
    /** encerrar só aparece para o dono, ou para todos quando ele não está na sala */
    canClose?: boolean;
    oncontrols?: (open: boolean) => void;
    onleave: () => void;
    onclose: () => void;
  };
  let { name, subtitle, sync = null, owner = false, controlsOpen = true, locked = false, canClose = true, oncontrols, onleave, onclose }: Props = $props();

  let copied = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      copied = 'Link copiado';
    } catch {
      copied = 'Não foi possível copiar o link';
    }
    clearTimeout(timer);
    timer = setTimeout(() => (copied = ''), 2500);
  }
</script>

<header class="room-head">
  <div class="what">
    <h1>{name}</h1>
    <p>{subtitle}</p>
  </div>
  <div class="actions">
    {#if sync}<span class="sync" data-level={sync}><i aria-hidden="true"></i>{sync === 'ok' ? 'Em sincronia' : 'Ajustando'}</span>{/if}
    {#if owner}
      <button class="switch" type="button" role="switch" aria-checked={controlsOpen} onclick={() => oncontrols?.(!controlsOpen)}>
        <span class="track" aria-hidden="true"><span class="knob"></span></span>
        <span>Todos controlam o vídeo</span>
      </button>
    {:else if locked}
      <span class="lock">Só o dono controla o vídeo</span>
    {/if}
    <Button onclick={copy}>Copiar link</Button>
    <Button variant="ghost" onclick={onleave}>Sair</Button>
    {#if canClose}<Button variant="ghost" onclick={onclose}>Encerrar sala</Button>{/if}
  </div>
  <p class="toast" role="status">{copied}</p>
</header>

<style>
  .room-head {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 12px 0 4px;
  }
  .what {
    min-width: 0;
  }
  h1 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-xl);
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .what p {
    color: var(--muted);
  }
  .sync {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .sync i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ok);
  }
  .sync[data-level='adjusting'] i {
    background: var(--warn);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .sync {
    margin-right: 8px;
  }
  .switch {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    padding: 0 12px 0 8px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font-size: 0.9375rem;
    font-weight: 600;
    cursor: pointer;
  }
  .switch:hover {
    background: var(--raised);
  }
  .track {
    position: relative;
    flex: none;
    width: 38px;
    height: 22px;
    border-radius: 11px;
    background: var(--line);
    transition: background-color 0.2s var(--ease);
  }
  .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--text);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.4);
    transition: transform 0.2s var(--ease);
  }
  .switch[aria-checked='true'] .track {
    background: var(--accent);
  }
  .switch[aria-checked='true'] .knob {
    transform: translateX(16px);
    background: var(--on-accent);
  }
  .lock {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: 16px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .toast {
    position: absolute;
    right: 0;
    top: 100%;
    z-index: 2;
    margin: 0;
    padding: 6px 12px;
    border-radius: var(--radius);
    background: var(--raised);
    border: 1px solid var(--line);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.4);
    font-size: var(--text-sm);
  }
  .toast:empty {
    display: none;
  }
</style>
