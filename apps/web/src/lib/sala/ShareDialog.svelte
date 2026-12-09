<script lang="ts">
  import { tick } from 'svelte';
  import Button from '../ui/Button.svelte';
  import { publicOrigin } from '../auth/actor';
  import { shareLink } from './password';

  // Janela "Compartilhar a sala": o link vai com ou sem a senha (no fragmento, que não chega ao servidor).
  type Props = { open: boolean; roomId: string; name: string; password?: string; onclose: () => void };
  let { open, roomId, name, password, onclose }: Props = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let withPassword = $state(true);
  let status = $state('');
  let opener: HTMLElement | null = null;
  const link = $derived(shareLink(publicOrigin(), roomId, withPassword ? password : undefined));
  const canShare = 'share' in navigator; // o app não tem SSR (+layout.ts)

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      opener = document.activeElement as HTMLElement | null;
      withPassword = true;
      status = '';
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  });
  async function close() {
    onclose();
    await tick();
    opener?.focus();
  }
  $effect(() => {
    dialog?.addEventListener('nav:close', close);
    return () => dialog?.removeEventListener('nav:close', close);
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      status = 'Link copiado';
    } catch {
      status = 'Não foi possível copiar o link';
    }
  }
  async function share() {
    try {
      await navigator.share({ title: name, url: link });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) status = 'Não foi possível compartilhar o link';
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="share-title" data-nav-layer oncancel={(e) => (e.preventDefault(), close())}>
  <h2 id="share-title">Compartilhar a sala</h2>
  <label for="share-link">Link</label>
  <input id="share-link" value={link} readonly onfocus={(e) => e.currentTarget.select()} />
  {#if password}
    <label class="check"><input type="checkbox" bind:checked={withPassword} onchange={() => (status = '')} /> Enviar com a senha</label>
    {#if !withPassword}<p class="hint">Quem receber vai digitar a senha.</p>{/if}
  {/if}
  <p class="status" role="status">{status}</p>
  <div class="actions">
    <Button variant="ghost" onclick={close}>Fechar</Button>
    {#if canShare}<Button onclick={share}>Compartilhar</Button>{/if}
    <Button variant="primary" onclick={copy}>Copiar</Button>
  </div>
</dialog>

<style>
  dialog {
    width: min(480px, calc(100vw - 32px));
    padding: 28px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-modal);
  }
  dialog::backdrop {
    background: rgb(5 8 14 / 0.72);
    backdrop-filter: blur(6px);
  }
  h2 {
    margin-bottom: 16px;
    font-size: var(--text-2xl);
    font-weight: 800;
  }
  label {
    display: block;
    margin-bottom: 8px;
    font-weight: 600;
  }
  #share-link {
    width: 100%;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--muted);
    text-overflow: ellipsis;
  }
  #share-link:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    margin: 8px 0 0;
    cursor: pointer;
  }
  .check input {
    width: 20px;
    height: 20px;
    accent-color: var(--accent);
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .status {
    min-height: 1.5em;
    margin-top: 8px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
