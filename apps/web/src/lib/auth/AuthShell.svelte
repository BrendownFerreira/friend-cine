<script lang="ts">
  import type { Snippet } from 'svelte';

  /** Moldura das telas de entrada: sem o cabeçalho do site, uma coluna centrada. */
  type Props = { title: string; lead?: string; children: Snippet; footer?: Snippet };
  let { title, lead, children, footer }: Props = $props();
</script>

<main id="conteudo" tabindex="-1" class="auth">
  <div class="card">
    <p class="brand">Friend Cine</p>
    <h1>{title}</h1>
    {#if lead}<p class="lead">{lead}</p>{/if}
    {@render children()}
  </div>
  {#if footer}<div class="footer">{@render footer()}</div>{/if}
</main>

<style>
  .auth {
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 16px;
    min-height: 100dvh;
    padding: calc(24px + var(--safe-top)) var(--gutter-end) calc(24px + var(--safe-bottom)) var(--gutter-start);
  }
  .auth:focus-visible {
    outline: none;
  }
  .card {
    display: grid;
    gap: 16px;
    width: min(440px, 100%);
    padding: 28px 24px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    box-shadow: var(--shadow-pop);
  }
  .brand {
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  h1 {
    font-size: var(--text-2xl);
  }
  .lead {
    color: var(--muted);
  }
  .footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px 16px;
  }
  .footer :global(a),
  .footer :global(button) {
    display: inline-flex;
    align-items: center;
    min-height: var(--tap);
    padding: 0 8px;
    border: 0;
    background: none;
    color: var(--muted);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .footer :global(a:hover),
  .footer :global(button:hover) {
    color: var(--text);
  }
</style>
