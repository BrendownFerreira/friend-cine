<script lang="ts">
  import type { SvelteSet } from 'svelte/reactivity';
  import Icon from '../ui/Icon.svelte';
  import { formatBytes } from '../ui/format';
  import FileTree from './FileTree.svelte';
  import type { TreeNode } from './torrent-view';

  // Árvore de arquivos do torrent: pastas recolhíveis, caixa de seleção por arquivo, os travados apagados com o motivo e sem caixa.
  type Props = { nodes: TreeNode[]; picked: SvelteSet<number>; label?: string };
  let { nodes, picked, label }: Props = $props();

  const toggle = (id: number, on: boolean) => (on ? picked.add(id) : picked.delete(id));
</script>

<ul class="tree" aria-label={label}>
  {#each nodes as n (n.type === 'folder' ? `d:${n.path}` : `f:${n.file.id}`)}
    {#if n.type === 'folder'}
      <li>
        <details open>
          <summary>
            <span class="chev"><Icon name="chevron-right" size={18} /></span>
            <span class="name" title={n.name}>{n.name}</span>
            <span class="size">{formatBytes(n.size)}</span>
          </summary>
          <FileTree nodes={n.children} {picked} />
        </details>
      </li>
    {:else if n.file.lockedReason}
      <li class="row locked">
        <span class="name" title={n.file.path}>{n.name}</span>
        <span class="size">{formatBytes(n.file.size)}</span>
        <span class="why">{n.file.lockedReason}</span>
      </li>
    {:else}
      <li>
        <label class="row">
          <input type="checkbox" checked={picked.has(n.file.id)} onchange={(e) => toggle(n.file.id, e.currentTarget.checked)} />
          <span class="name" title={n.file.path}>{n.name}</span>
          <span class="size">{formatBytes(n.file.size)}</span>
        </label>
      </li>
    {/if}
  {/each}
</ul>

<style>
  .tree {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  details > :global(.tree) {
    margin-left: 14px;
    padding-left: 10px;
    border-left: 1px solid var(--line);
  }
  summary,
  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    padding: 0 8px;
    border-radius: var(--radius);
  }
  summary {
    cursor: pointer;
    list-style: none;
    font-weight: 700;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover,
  label.row:hover {
    background: var(--raised);
  }
  .chev {
    display: grid;
    color: var(--muted);
  }
  details[open] > summary .chev {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: no-preference) {
    .chev {
      transition: transform 0.15s var(--ease);
    }
  }
  label.row {
    cursor: pointer;
  }
  input[type='checkbox'] {
    width: 20px;
    height: 20px;
    margin: 0;
    accent-color: var(--accent);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .size {
    color: var(--muted);
    font-size: 0.9375rem;
    font-variant-numeric: tabular-nums;
  }
  /* travado: sem caixa, nome apagado e o motivo na linha de baixo */
  .locked {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'name size'
      'why why';
    padding-top: 6px;
    padding-bottom: 6px;
    color: var(--muted);
  }
  .locked .name {
    grid-area: name;
    padding-left: 30px; /* alinha com o nome dos arquivos que têm caixa */
  }
  .locked .size {
    grid-area: size;
  }
  .why {
    grid-area: why;
    padding-left: 30px;
    font-size: var(--text-sm);
  }
</style>
