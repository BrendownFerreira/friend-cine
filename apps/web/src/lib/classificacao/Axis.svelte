<script lang="ts">
  import type { Snippet } from 'svelte';

  // Moldura dos três painéis: a frase que explica o eixo e o estilo que as listas dividem.
  let { lede, children }: { lede: string; children: Snippet } = $props();
</script>

<div class="axis">
  <p class="lede">{lede}</p>
  {@render children()}
</div>

<style>
  .lede {
    max-width: 62ch;
    margin: 0 0 24px;
    color: var(--muted);
  }
  .axis :global(.new) {
    max-width: 640px;
    margin-bottom: 32px;
  }
  .axis :global(.new h2) {
    margin-bottom: 12px;
    font-size: var(--text-lg);
  }
  .axis :global(.skeletons) {
    display: grid;
    gap: 8px;
  }
  .axis :global(.list) {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line);
  }
  .axis :global(.name) {
    font-weight: 700;
  }
  .axis :global(.alt),
  .axis :global(.count) {
    margin-inline-start: 12px;
    font-size: var(--text-sm);
    color: var(--muted);
  }
  .axis :global(.lang) {
    font-weight: 700;
  }
  .axis :global(.count.none) {
    font-style: italic;
  }
  .axis :global(.alert) {
    margin-bottom: 12px;
    color: var(--bad);
  }
</style>
