<script lang="ts">
  import type { Activity } from '@friend-cine/shared';
  import Icon from '../ui/Icon.svelte';
  import { formatRelative } from '../ui/format';
  import { sentence } from './activity-view';
  import DiffView from './DiffView.svelte';

  let { item }: { item: Activity } = $props();
  let open = $state(false);
  const hasDiff = $derived(item.before != null || item.after != null);
  const time = $derived(new Date(item.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
</script>

<li>
  <div class="head">
    <div class="text">
      <p class="what">{sentence(item)}</p>
      <p class="sum">{item.summary}</p>
    </div>
    <time datetime={item.at} title={new Date(item.at).toLocaleString('pt-BR')}>{time}, {formatRelative(item.at)}</time>
  </div>
  {#if hasDiff}
    <button type="button" class="toggle" aria-expanded={open} aria-controls="diff-{item.id}" onclick={() => (open = !open)}>
      <span class="chev" class:open><Icon name="close" size={14} /></span>
      {open ? 'Ocultar o que mudou' : 'Ver o que mudou'}
    </button>
    {#if open}<div class="diff" id="diff-{item.id}"><DiffView before={item.before} after={item.after} /></div>{/if}
  {/if}
</li>

<style>
  li {
    padding: 14px 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  .head {
    display: flex;
    justify-content: space-between;
    gap: 16px;
  }
  .what {
    font-weight: 600;
  }
  .sum,
  time {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .sum {
    overflow-wrap: anywhere;
  }
  time {
    flex: none;
    text-align: right;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: var(--tap);
    margin-bottom: -10px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }
  .toggle:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .chev {
    display: inline-grid;
    transform: rotate(45deg);
    transition: transform 0.2s var(--ease);
  }
  .chev.open {
    transform: rotate(0deg);
  }
  .diff {
    margin-top: 14px;
    padding: 12px 14px;
    border-radius: var(--radius);
    background: var(--surface);
    border: 1px solid var(--line);
  }
  @media (max-width: 520px) {
    .head {
      flex-direction: column;
      gap: 2px;
    }
    time {
      text-align: left;
    }
  }
</style>
