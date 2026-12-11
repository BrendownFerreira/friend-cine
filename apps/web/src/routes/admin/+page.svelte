<script lang="ts">
  import ActivityBlock from '../../lib/admin/ActivityBlock.svelte';
  import HealthBlock from '../../lib/admin/HealthBlock.svelte';
  import IncomingBlock from '../../lib/admin/IncomingBlock.svelte';
  import QueueBlocks from '../../lib/admin/QueueBlocks.svelte';
  import Can from '../../lib/auth/Can.svelte';
  import { account } from '../../lib/auth/actor';
  import EmptyState from '../../lib/ui/EmptyState.svelte';

  // conta sem nenhuma destas áreas: o painel diria nada, então explica
  const areas = ['server.read', 'queue.manage', 'incoming.manage', 'activity.read'] as const;
  const any = $derived(areas.some((p) => $account?.permissions.includes(p)));
</script>

<svelte:head><title>Painel | Administração | Friend Cine</title></svelte:head>

<h1>Painel</h1>

{#if !any}
  <EmptyState illustration="Busca" icon="lock" title="Nada para mostrar aqui" text="Sua conta não tem permissão para nenhuma das áreas do painel. Use o menu para abrir as telas que você pode gerenciar." />
{:else}
  <div class="grid">
    <Can permission="server.read"><div class="wide"><HealthBlock /></div></Can>
    <Can permission="queue.manage"><QueueBlocks /></Can>
    <Can permission="incoming.manage"><IncomingBlock /></Can>
    <Can permission="activity.read"><ActivityBlock /></Can>
  </div>
{/if}

<style>
  h1 {
    margin-bottom: 16px;
    font-size: var(--text-xl);
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .wide {
    grid-column: 1 / -1;
    min-width: 0;
  }
  @media (min-width: 720px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
