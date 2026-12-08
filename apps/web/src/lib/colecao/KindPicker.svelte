<script lang="ts">
  import { CollectionKind } from '@friend-cine/shared';
  import { KIND_LABELS } from './items';

  // Tipo da coleção em pílulas, como o Formato do título na Entrada e no Editar.
  type Props = { id: string; label: string; value: CollectionKind; disabled?: boolean; onchange: (k: CollectionKind) => void };
  let { id, label, value, disabled = false, onchange }: Props = $props();
</script>

<div class="kind">
  <span class="lbl" {id}>{label}</span>
  <div class="pills" role="group" aria-labelledby={id}>
    {#each CollectionKind.options as k (k)}
      <button type="button" aria-pressed={value === k} {disabled} onclick={() => value !== k && onchange(k)}>{KIND_LABELS[k].one}</button>
    {/each}
  </div>
</div>

<style>
  .kind {
    display: grid;
    gap: 6px;
  }
  .lbl {
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--muted);
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  button {
    min-height: var(--tap);
    padding: 0 13px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    color: var(--text);
    border-color: var(--muted);
  }
  button[aria-pressed='true'] {
    background: var(--text);
    border-color: var(--text);
    color: var(--bg);
  }
  button:disabled {
    cursor: default;
    opacity: 0.6;
  }
</style>
