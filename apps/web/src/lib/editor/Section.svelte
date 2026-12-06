<script lang="ts">
  import type { Snippet } from 'svelte';

  type Props = { title: string; hint?: string; children: Snippet };
  let { title, hint, children }: Props = $props();
  const uid = $props.id();
</script>

<section class="sec" aria-labelledby={uid}>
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
    border-radius: 12px;
    background: var(--surface);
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
    font-size: 0.9375rem;
  }
  @media (min-width: 720px) {
    .sec {
      padding: 24px;
    }
  }
</style>
