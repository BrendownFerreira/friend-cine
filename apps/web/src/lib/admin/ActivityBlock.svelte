<script lang="ts">
  import { apiCall } from '../api';
  import { sentence } from '../atividade/activity-view';
  import { formatRelative } from '../ui/format';
  import Block from './Block.svelte';
  import { createLoad } from './load.svelte';

  const load = createLoad(() => apiCall('listActivity', { query: { pageSize: 8 } }));
  const data = $derived(load.state.data);
</script>

<Block id="b-atividade" title="Atividade recente" href="/admin/atividade" linkLabel="Ver tudo" loading={load.state.loading} error={load.state.error && !data ? load.state.error : ''} empty={data && data.items.length === 0 ? 'Nenhuma atividade registrada ainda.' : ''} onretry={load.reload}>
  {#if data}
    <ul class="list">
      {#each data.items as a (a.id)}
        <li>
          <span class="text">{sentence(a)}</span>
          <time class="when" datetime={a.at}>{formatRelative(a.at)}</time>
        </li>
      {/each}
    </ul>
  {/if}
</Block>

<style>
  .list {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 0 12px;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .text {
    overflow-wrap: anywhere;
  }
  .when {
    color: var(--muted);
    font-size: var(--text-sm);
    white-space: nowrap;
  }
  @media (max-width: 479px) {
    li {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
