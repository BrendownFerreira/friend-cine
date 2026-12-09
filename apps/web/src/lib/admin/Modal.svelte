<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  /**
   * Diálogo de formulário ou de confirmação, com o erro da API dentro dele (perto de onde a pessoa agiu).
   * O formulário é este: Enter num campo envia só ele. `submitLabel` vazio mostra só "Fechar"; `cancelLabel` troca o texto de "Cancelar". O foco vai ao primeiro campo
   * (ou a "Cancelar", se não há campo) e, ao fechar, volta ao controle que abriu.
   */
  type Props = {
    open: boolean;
    title: string;
    submitLabel: string;
    cancelLabel?: string;
    busy?: boolean;
    error?: string;
    errorId?: string;
    danger?: boolean;
    onsubmit: () => void;
    onclose: () => void;
    children?: Snippet;
  };
  let { open, title, submitLabel, cancelLabel = '', busy = false, error = '', errorId, danger = false, onsubmit, onclose, children }: Props = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  const uid = $props.id();
  const alertId = $derived(errorId ?? `${uid}-erro`);

  const close = () => {
    if (!busy) onclose();
  };

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      void tick().then(() => {
        const first = dialog?.querySelector<HTMLElement>('input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled)');
        (first ?? dialog?.querySelector<HTMLElement>('[data-cancel]'))?.focus();
      });
    } else if (!open && dialog.open) dialog.close();
  });
  $effect(() => {
    dialog?.addEventListener('nav:close', close);
    return () => dialog?.removeEventListener('nav:close', close);
  });
</script>

<dialog bind:this={dialog} aria-labelledby="{uid}-t" data-nav-layer oncancel={(e) => (e.preventDefault(), close())}>
  <form
    novalidate
    onsubmit={(e) => {
      e.preventDefault();
      if (!busy) onsubmit();
    }}
  >
    <header>
      <h2 id="{uid}-t">{title}</h2>
      <button type="button" class="x" aria-label="Fechar" onclick={close}><Icon name="close" /></button>
    </header>
    <div class="body">{@render children?.()}</div>
    {#if error}<p id={alertId} class="alert" role="alert">{error}</p>{/if}
    <div class="actions">
      <Button type="button" variant="ghost" data-cancel onclick={close}>{cancelLabel || (submitLabel ? 'Cancelar' : 'Fechar')}</Button>
      {#if submitLabel}<Button type="submit" variant="primary" class={danger ? 'danger' : ''} loading={busy}>{submitLabel}</Button>{/if}
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    padding: 0;
    overflow: auto;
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
  form {
    display: grid;
    gap: 16px;
    padding: 20px;
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  h2 {
    font-size: var(--text-lg);
    font-weight: 800;
    overflow-wrap: anywhere;
  }
  .x {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    margin: -10px -10px 0 0;
    border: 0;
    border-radius: var(--radius);
    background: none;
    cursor: pointer;
  }
  .x:hover {
    background: var(--raised);
  }
  .body {
    display: grid;
    gap: 14px;
  }
  .body > :global(p) {
    color: var(--muted);
  }
  .alert {
    color: var(--bad);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  dialog :global(.danger) {
    background: var(--bad);
  }
  dialog :global(.danger:hover:not(:disabled)) {
    background: color-mix(in srgb, var(--bad) 88%, white);
  }
  @media (max-width: 599px) {
    form {
      padding: 16px;
    }
    .actions :global(.btn) {
      flex: 1;
    }
  }
</style>
