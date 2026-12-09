<script lang="ts">
  import { apiCall } from '../../../lib/api';
  import Block from '../../../lib/admin/Block.svelte';
  import { createLoad } from '../../../lib/admin/load.svelte';
  import { PERMISSION_INFO } from '../../../lib/admin/permissions';
  import SettingRow from '../../../lib/admin/SettingRow.svelte';
  import TmdbRefreshAll from '../../../lib/admin/TmdbRefreshAll.svelte';
  import Can from '../../../lib/auth/Can.svelte';

  const settings = createLoad(() => apiCall('listSettings', {}));
  const items = $derived(settings.state.data?.items ?? []);
</script>

<svelte:head><title>Configuração | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <h1>Configuração</h1>
  <p class="lede">As opções do servidor e as ações de manutenção.</p>

  <div class="blocks">
    <Block
      id="configuracoes"
      title="Configurações"
      loading={settings.state.loading}
      error={settings.state.error && !settings.state.data ? settings.state.error : ''}
      empty={!settings.state.loading && !settings.state.error && items.length === 0 ? 'Nenhuma configuração ainda. As opções aparecem aqui quando o servidor passar a oferecê-las.' : ''}
      onretry={settings.reload}
    >
      <div class="list">
        {#each items as s (s.key)}<SettingRow setting={s} onsaved={() => settings.reload()} />{/each}
      </div>
    </Block>

    <Block id="manutencao" title="Manutenção">
      <Can permission="catalog.write">
        <TmdbRefreshAll />
        {#snippet fallback()}
          <p class="why">Atualizar os dados do TMDB mexe nos títulos do catálogo, então também pede a permissão "{PERMISSION_INFO['catalog.write'].label}", que a sua conta não tem.</p>
        {/snippet}
      </Can>
    </Block>
  </div>
</div>

<style>
  .wrap {
    padding-bottom: 48px;
  }
  .lede {
    max-width: 66ch;
    margin: 8px 0 20px;
    color: var(--muted);
  }
  .blocks {
    display: grid;
    gap: 16px;
    max-width: 880px;
  }
  .list {
    display: grid;
  }
  .why {
    color: var(--muted);
  }
</style>
