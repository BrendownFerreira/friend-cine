<script lang="ts">
  import type { Snippet } from 'svelte';

  type Props = { title: string; hint?: string; id?: string; children: Snippet };
  let { title, hint, id, children }: Props = $props();
  const uid = $props.id();
</script>

<section class="sec" {id} aria-labelledby={uid}>
  <header>
    <h2 id={uid}>{title}</h2>
    {#if hint}<p>{hint}</p>{/if}
  </header>
  {@render children()}
</section>

<style>
  .sec {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding: 20px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    /* âncora do índice: não para sob o cabeçalho fixo */
    scroll-margin-top: calc(var(--header-h) + 16px);
  }
  header {
    display: grid;
    gap: 4px;
  }
  h2 {
    font-size: var(--text-lg);
  }
  p {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  @media (min-width: 720px) {
    .sec {
      padding: 24px;
    }
  }
</style>
