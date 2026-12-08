<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import { stripText } from './disk';

  let { free, reserve }: { free: number | null; reserve: number } = $props();
  const text = $derived(stripText({ free, reserve }));
</script>

<!-- a região fica sempre no DOM: o leitor de tela só anuncia o texto que entra nela -->
<div role="status">
  {#if text}
    <p class="strip"><Icon name="alert" size={18} /><span>{text}</span></p>
  {/if}
</div>

<style>
  .strip {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin: 0 0 24px;
    padding: 10px 14px;
    border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent);
    border-left-width: 4px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--warn) 10%, var(--surface));
    color: var(--text);
    font-size: var(--text-sm, 0.875rem);
    overflow-wrap: anywhere;
  }
  .strip :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--warn);
  }
</style>
