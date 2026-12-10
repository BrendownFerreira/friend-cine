<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Icon from '../ui/Icon.svelte';

  /** Campo de formulário com rótulo, dica e erro ligados ao input por aria. `readonly`: valor que a pessoa vê e não muda (o e-mail do convite). */
  type Props = {
    id: string;
    label: string;
    value: string;
    type?: 'text' | 'password' | 'email';
    autocomplete?: HTMLInputAttributes['autocomplete'];
    error?: string;
    hint?: string;
    sharedError?: string;
    readonly?: boolean;
    maxlength?: number;
    input?: HTMLInputElement;
  };
  let { id, label, value = $bindable(), type = 'text', autocomplete, error = '', hint = '', sharedError = '', readonly = false, maxlength, input = $bindable() }: Props = $props();
  // sharedError: id de um erro que vale para vários campos (o do login, que é um só)
  const describedby = $derived([hint ? `${id}-dica` : '', error ? `${id}-erro` : '', sharedError].filter(Boolean).join(' ') || undefined);
</script>

<div class="field">
  <label for={id}>{label}</label>
  <div class="control">
    <input {id} bind:this={input} bind:value {type} {autocomplete} {maxlength} {readonly} aria-readonly={readonly || undefined} autocapitalize="none" spellcheck="false" aria-invalid={error || sharedError ? 'true' : undefined} aria-describedby={describedby} />
    {#if readonly}<span class="lock" aria-hidden="true"><Icon name="lock" size={16} /></span>{/if}
  </div>
  {#if hint}<p id="{id}-dica" class="hint">{hint}</p>{/if}
  {#if error}<p id="{id}-erro" class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .field {
    display: grid;
    gap: 6px;
  }
  label {
    font-weight: 600;
  }
  .control {
    position: relative;
    display: grid;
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
  /* travado: segue focável e copiável, mas não parece campo para digitar */
  input[readonly] {
    padding-right: 42px;
    border-style: dashed;
    background: transparent;
    color: var(--muted);
    cursor: default;
    text-overflow: ellipsis;
  }
  .lock {
    position: absolute;
    inset-block: 0;
    right: 14px;
    display: grid;
    place-items: center;
    color: var(--muted);
    pointer-events: none;
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .error {
    color: var(--bad);
    font-size: var(--text-sm);
  }
</style>
