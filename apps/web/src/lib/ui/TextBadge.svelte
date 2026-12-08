<script lang="ts">
  import type { Snippet } from 'svelte';

  // `outline`: o mesmo traço do badge de formato da página do título; `overlay`: sobre o pôster, fundo escuro que lê sobre qualquer imagem
  type Props = { variant?: 'outline' | 'overlay'; title?: string; decorative?: boolean; children: Snippet };
  let { variant = 'outline', title, decorative = false, children }: Props = $props();
</script>

<span class="badge {variant}" {title} aria-hidden={decorative ? 'true' : undefined}>{@render children()}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    flex: none;
    font-weight: 600;
    white-space: nowrap;
  }
  .outline {
    padding: 2px 10px;
    border: 1px solid color-mix(in srgb, var(--text) 45%, transparent);
    border-radius: var(--radius-xs);
    font-size: var(--text-sm);
  }
  .overlay {
    height: 22px;
    padding: 0 6px;
    border-radius: 4px;
    background: rgb(10 14 23 / 0.78);
    color: var(--text);
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.01em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
</style>
