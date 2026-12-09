<script lang="ts">
  /** Lista de escolha com rótulo, dica e erro ligados ao campo por aria (o par do Field, que é de texto). */
  type Option = { value: number | string; label: string };
  type Props = { id: string; label: string; value: number | string; options: Option[]; error?: string; hint?: string; sharedError?: string };
  let { id, label, value = $bindable(), options, error = '', hint = '', sharedError = '' }: Props = $props();
  const describedby = $derived([hint ? `${id}-dica` : '', error ? `${id}-erro` : '', sharedError].filter(Boolean).join(' ') || undefined);
</script>

<div class="field">
  <label for={id}>{label}</label>
  <select {id} bind:value aria-invalid={error ? 'true' : undefined} aria-describedby={describedby}>
    {#each options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
  </select>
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
  select {
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  select:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  select[aria-invalid='true'] {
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
