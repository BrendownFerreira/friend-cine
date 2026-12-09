<script lang="ts">
  import { apiCall } from '../api';
  import { formatBytes } from '../ui/format';
  import Block from './Block.svelte';
  import { createLoad } from './load.svelte';

  const load = createLoad(() => apiCall('listIncoming', { query: { pageSize: 5 } }));
  const data = $derived(load.state.data);
</script>

<Block id="b-entrada" title="Entrada" href="/admin/entrada" linkLabel="Abrir a Entrada" loading={load.state.loading} error={load.state.error && !data ? load.state.error : ''} empty={data && data.total === 0 ? 'Nada esperando para ser classificado.' : ''} onretry={load.reload}>
  {#if data}
    <p><strong class="tabular">{data.total}</strong> {data.total === 1 ? 'arquivo espera' : 'arquivos esperam'} para ser classificado.</p>
    <ul class="list">
      {#each data.items as file (file.id)}
        <li><span class="name">{file.filename}</span> <span class="size tabular">{formatBytes(file.size)}</span></li>
      {/each}
    </ul>
  {/if}
</Block>

<style>
  .list {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .size {
    flex: none;
    color: var(--muted);
    font-size: var(--text-sm);
  }
</style>
