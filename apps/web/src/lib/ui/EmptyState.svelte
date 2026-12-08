<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from './Icon.svelte';

  type Props = { title: string; text?: string; icon?: IconName; children?: Snippet };
  let { title, text, icon = 'search', children }: Props = $props();
</script>

<div class="empty">
  <span class="icon"><Icon name={icon} size={28} /></span>
  <h2>{title}</h2>
  {#if text}<p>{text}</p>{/if}
  {#if children}<div class="action">{@render children()}</div>{/if}
</div>

<style>
  .empty {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 48px 16px;
    text-align: center;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    margin-bottom: 8px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--muted);
  }
  p {
    max-width: 44ch;
    color: var(--muted);
  }
  .action {
    margin-top: 16px;
  }
</style>
