<script lang="ts">
  import Button from '../ui/Button.svelte';

  // Confirmação em diálogo modal: o foco começa em "Cancelar" (o gesto seguro) e Esc cancela.
  type Props = { open: boolean; title: string; text: string; confirmLabel: string; cancelLabel?: string; danger?: boolean; onconfirm: () => void; oncancel: () => void };
  let { open, title, text, confirmLabel, cancelLabel = 'Cancelar', danger = false, onconfirm, oncancel }: Props = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  const uid = $props.id();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });
  $effect(() => {
    dialog?.addEventListener('nav:close', oncancel);
    return () => dialog?.removeEventListener('nav:close', oncancel);
  });
</script>

<dialog bind:this={dialog} role="alertdialog" aria-labelledby="{uid}-t" aria-describedby="{uid}-d" data-nav-layer oncancel={(e) => (e.preventDefault(), oncancel())}>
  <h2 id="{uid}-t">{title}</h2>
  <p id="{uid}-d">{text}</p>
  <div class="actions">
    <Button type="button" variant="ghost" onclick={oncancel} autofocus>{cancelLabel}</Button>
    <Button type="button" variant="primary" class={danger ? 'danger' : ''} onclick={onconfirm}>{confirmLabel}</Button>
  </div>
</dialog>

<style>
  dialog {
    width: min(460px, calc(100vw - 32px));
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
    font-size: var(--text-xl);
    font-weight: 800;
  }
  p {
    margin-top: 8px;
    color: var(--muted);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 24px;
  }
  dialog :global(.danger) {
    background: var(--bad);
  }
  dialog :global(.danger:hover:not(:disabled)) {
    background: color-mix(in srgb, var(--bad) 88%, white);
  }
</style>
