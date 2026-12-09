<script lang="ts">
  import type { Snippet } from 'svelte';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Skeleton from '../ui/Skeleton.svelte';

  /** Bloco do painel: título, atalho e os três estados (carregando, erro, vazio). `empty` preenche quando não há nada a mostrar. */
  type Props = { id: string; title: string; href?: string; linkLabel?: string; loading?: boolean; error?: string; empty?: string; tone?: 'bad'; onretry?: () => void; children?: Snippet };
  let { id, title, href, linkLabel = 'Abrir', loading = false, error = '', empty = '', tone, onretry, children }: Props = $props();
</script>

<section class="block" class:bad={tone === 'bad'} aria-labelledby={id}>
  <header>
    <h2 id={id}>{title}</h2>
    {#if href}<a {href}>{linkLabel}<Icon name="chevron-right" size={16} /></a>{/if}
  </header>
  {#if loading}
    <div class="loading" aria-busy="true" aria-label={`Carregando: ${title}`}>
      <Skeleton height="18px" width="60%" />
      <Skeleton height="18px" />
      <Skeleton height="18px" width="80%" />
    </div>
  {:else if error}
    <div class="error" role="alert">
      <Icon name="alert" size={20} />
      <p>{error}</p>
      {#if onretry}<Button variant="ghost" icon="refresh" onclick={onretry}>Tentar de novo</Button>{/if}
    </div>
  {:else if empty}
    <p class="empty">{empty}</p>
  {:else if children}
    {@render children()}
  {/if}
</section>

<style>
  .block {
    display: grid;
    align-content: start;
    gap: 12px;
    min-width: 0;
    padding: 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
  .block.bad {
    border-color: color-mix(in srgb, var(--bad) 40%, var(--line));
    background: color-mix(in srgb, var(--bad) 6%, var(--surface));
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  h2 {
    font-size: var(--text-md);
  }
  .bad h2 {
    color: var(--bad);
  }
  header a {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: var(--tap);
    padding: 0 8px;
    margin-right: -8px;
    border-radius: var(--radius);
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
    text-decoration: none;
  }
  header a:hover {
    color: var(--text);
  }
  .loading {
    display: grid;
    gap: 10px;
  }
  .empty {
    color: var(--muted);
  }
  .error {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 4px 10px;
    color: var(--text);
  }
  .error > :global(svg) {
    color: var(--bad);
  }
  .error :global(.btn) {
    grid-column: 2;
    justify-self: start;
    margin-left: -20px;
  }
</style>
