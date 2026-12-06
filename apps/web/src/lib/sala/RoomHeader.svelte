<script lang="ts">
  import Button from '../ui/Button.svelte';

  type Props = { name: string; subtitle: string; sync?: 'ok' | 'adjusting' | null; onleave: () => void; onclose: () => void };
  let { name, subtitle, sync = null, onleave, onclose }: Props = $props();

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
    <div class="line">
      <p>{subtitle}</p>
      {#if sync}<span class="sync" data-level={sync}><i aria-hidden="true"></i>{sync === 'ok' ? 'Em sincronia' : 'Ajustando'}</span>{/if}
    </div>
  </div>
  <div class="actions">
    <Button onclick={copy}>Copiar link</Button>
    <Button variant="ghost" onclick={onleave}>Sair</Button>
    <Button variant="ghost" onclick={onclose}>Encerrar sala</Button>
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
    padding-bottom: 12px;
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
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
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
    gap: 8px;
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
