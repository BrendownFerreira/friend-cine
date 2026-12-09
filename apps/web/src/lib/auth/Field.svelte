<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  /** Campo de formulário com rótulo, dica e erro ligados ao input por aria. */
  type Props = { id: string; label: string; value: string; type?: 'text' | 'password'; autocomplete?: HTMLInputAttributes['autocomplete']; error?: string; hint?: string; sharedError?: string; input?: HTMLInputElement };
  let { id, label, value = $bindable(), type = 'text', autocomplete, error = '', hint = '', sharedError = '', input = $bindable() }: Props = $props();
  // sharedError: id de um erro que vale para vários campos (o do login, que é um só)
  const describedby = $derived([hint ? `${id}-dica` : '', error ? `${id}-erro` : '', sharedError].filter(Boolean).join(' ') || undefined);
</script>

<div class="field">
  <label for={id}>{label}</label>
  <input {id} bind:this={input} bind:value {type} {autocomplete} autocapitalize="none" spellcheck="false" aria-invalid={error || sharedError ? 'true' : undefined} aria-describedby={describedby} />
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
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .error {
    color: var(--bad);
    font-size: var(--text-sm);
  }
</style>
