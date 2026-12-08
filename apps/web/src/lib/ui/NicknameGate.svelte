<script lang="ts">
  import { ActorSchema } from '@friend-cine/shared';
  import { nickname } from '../nickname';
  import Button from './Button.svelte';

  // Pedido uma vez (sem apelido não há como entrar); "Trocar" reabre com Cancelar.
  type Props = { open: boolean; required: boolean; onclose: () => void };
  let { open, required, onclose }: Props = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let value = $state('');
  let error = $state('');

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      value = $nickname;
      error = '';
      dialog.showModal(); // modal nativo: foco preso e fundo inerte
    } else if (!open && dialog.open) dialog.close();
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const parsed = ActorSchema.safeParse(value);
    if (!parsed.success) {
      error = 'Use de 1 a 32 caracteres.';
      return;
    }
    nickname.set(parsed.data);
    onclose();
  }
  const dismiss = () => !required && onclose();
  $effect(() => {
    dialog?.addEventListener('nav:close', dismiss);
    return () => dialog?.removeEventListener('nav:close', dismiss);
  });
</script>

<dialog bind:this={dialog} aria-labelledby="nick-title" data-nav-layer oncancel={(e) => (e.preventDefault(), dismiss())}>
  <form onsubmit={submit} novalidate>
    <h2 id="nick-title">{required ? 'Como podemos te chamar?' : 'Trocar apelido'}</h2>
    <p class="hint">Seu apelido aparece na sala e na atividade. Fica salvo só neste aparelho.</p>
    <label for="nick">Apelido</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input id="nick" bind:value maxlength="32" autocomplete="nickname" autocapitalize="words" autofocus aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'nick-error' : undefined} />
    {#if error}<p id="nick-error" class="error" role="alert">{error}</p>{/if}
    <div class="actions">
      {#if !required}<Button type="button" variant="ghost" onclick={dismiss}>Cancelar</Button>{/if}
      <Button type="submit" variant="primary">{required ? 'Entrar' : 'Salvar'}</Button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(420px, calc(100vw - 32px));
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
  form {
    display: grid;
    gap: 8px;
  }
  h2 {
    font-size: var(--text-2xl);
    font-weight: 800;
  }
  .hint {
    color: var(--muted);
    margin-bottom: 12px;
  }
  label {
    font-weight: 600;
  }
  input {
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .error {
    color: var(--bad);
    font-size: var(--text-sm);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
</style>
