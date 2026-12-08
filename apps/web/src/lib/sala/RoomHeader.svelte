<script lang="ts">
  import Button from '../ui/Button.svelte';
  import ShareDialog from './ShareDialog.svelte';

  type Props = {
    roomId: string;
    /** senha guardada neste navegador: a janela de compartilhar oferece mandá-la no link */
    password?: string;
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
    /** a janela de compartilhar está aberta (a página a abre quando a sala é recém-criada) */
    sharing?: boolean;
    oncontrols?: (open: boolean) => void;
    onleave: () => void;
    onclose: () => void;
  };
  let { roomId, password, name, subtitle, sync = null, owner = false, controlsOpen = true, locked = false, canClose = true, sharing = $bindable(false), oncontrols, onleave, onclose }: Props = $props();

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
    <!-- compartilhar e sair juntos; encerrar (vale para todos e pede confirmação) fica à parte, na cor de perigo -->
    <div class="buttons">
      <Button onclick={() => (sharing = true)}>Compartilhar</Button>
      <Button variant="ghost" onclick={onleave}>Sair</Button>
      {#if canClose}<Button variant="ghost" class="end" onclick={onclose}>Encerrar sala</Button>{/if}
    </div>
  </div>
  <ShareDialog open={sharing} {roomId} {name} {password} onclose={() => (sharing = false)} />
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
  .buttons {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .buttons :global(.end) {
    color: var(--bad);
  }
  .buttons :global(.end:hover) {
    background: color-mix(in srgb, var(--bad) 14%, transparent);
    color: var(--bad);
  }
  /* celular: o nome em cima, o estado numa linha e os botões numa só fileira, com encerrar na ponta */
  @media (max-width: 899px) {
    .actions,
    .buttons {
      flex: 1 1 100%;
    }
    .buttons :global(.btn) {
      padding-inline: 14px;
    }
    .buttons :global(.end) {
      margin-left: auto;
    }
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
    font-size: var(--text-ui);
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
    border-radius: var(--radius-pill);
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
    border-radius: var(--radius-pill);
    color: var(--muted);
    font-size: var(--text-sm);
  }
</style>
