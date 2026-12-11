<script lang="ts">
  import type { Role } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import { apiCall } from '../../../lib/api';
  import { createLoad } from '../../../lib/admin/load.svelte';
  import Modal from '../../../lib/admin/Modal.svelte';
  import { permissionSummary } from '../../../lib/admin/permissions';
  import RoleModal from '../../../lib/admin/RoleModal.svelte';
  import { messageOf } from '../../../lib/auth/session';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';
  import TextBadge from '../../../lib/ui/TextBadge.svelte';

  const roles = createLoad(() => apiCall('listRoles', {}));
  const items = $derived(roles.state.data?.items ?? []);

  let dialog = $state<{ kind: 'edit'; role: Role | null } | { kind: 'delete'; role: Role } | null>(null);
  let notice = $state('');
  let busy = $state(false);
  let error = $state('');
  let title: HTMLHeadingElement | undefined = $state();

  const uses = (n: number) => `${n} ${n === 1 ? 'conta' : 'contas'}`;
  // o porquê de o cargo não poder ser apagado (nulo: pode)
  const whyKept = (r: Role) => (r.system ? 'Cargo de sistema não se apaga.' : r.accountCount > 0 ? `Em uso por ${uses(r.accountCount)}: mude o cargo delas antes de apagar.` : null);
  const close = () => (dialog = null);

  async function saved(text: string) {
    close();
    await roles.reload();
    notice = text;
  }

  async function remove() {
    if (dialog?.kind !== 'delete') return;
    const r = dialog.role;
    busy = true;
    error = '';
    try {
      await apiCall('deleteRole', { params: { id: r.id } });
      close();
      await roles.reload();
      notice = `Cargo ${r.name} apagado.`;
      await tick();
      title?.focus(); // a linha do cargo sumiu: o foco vai ao título da página
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Cargos | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <header class="head">
    <h1 bind:this={title} tabindex="-1">Cargos</h1>
    <Button variant="primary" icon="lock" onclick={() => ((notice = ''), (dialog = { kind: 'edit', role: null }))} disabled={roles.state.loading || !!roles.state.error}>Novo cargo</Button>
  </header>
  <p class="lede">Um cargo junta permissões, e cada conta tem um cargo. Os cargos de sistema (Administrador e Usuário) não se apagam nem mudam de nome.</p>
  <p class="notice" role="status">{notice}</p>

  {#if roles.state.loading}
    <div class="loading" aria-busy="true" aria-label="Carregando os cargos">
      {#each [0, 1, 2] as i (i)}<Skeleton height="64px" />{/each}
    </div>
  {:else if roles.state.error && !roles.state.data}
    <ErrorState message={roles.state.error} onretry={roles.reload} />
  {:else if items.length === 0}
    <EmptyState illustration="ListaVazia" icon="lock" title="Nenhum cargo ainda." text="Crie o primeiro em Novo cargo." />
  {:else}
    {#if roles.state.error}<p class="alert" role="alert">{roles.state.error} A lista abaixo pode estar desatualizada.</p>{/if}
    <ul class="rows">
      {#each items as r (r.id)}
        {@const why = whyKept(r)}
        <li>
          <div class="main">
            <p class="name"><strong>{r.name}</strong>{#if r.system}<TextBadge title="Cargo de sistema: não se apaga nem muda de nome">Sistema</TextBadge>{/if}</p>
            <p class="meta">{uses(r.accountCount)} · {r.permissions.length} de 11 permissões</p>
            <p class="perms">{permissionSummary(r.permissions)}</p>
          </div>
          <div class="acts">
            <Button variant="ghost" aria-label={r.slug === 'admin' ? `Ver as permissões do cargo ${r.name}` : `Editar o cargo ${r.name}`} onclick={() => ((notice = ''), (dialog = { kind: 'edit', role: r }))}>{r.slug === 'admin' ? 'Ver permissões' : 'Editar'}</Button>
            <Button variant="ghost" disabled={!!why} aria-label={`Apagar o cargo ${r.name}`} aria-describedby={why ? `porque-${r.id}` : undefined} onclick={() => ((error = notice = ''), (dialog = { kind: 'delete', role: r }))}>Apagar</Button>
          </div>
          {#if why}<p id="porque-{r.id}" class="why">{why}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<RoleModal open={dialog?.kind === 'edit'} role={dialog?.kind === 'edit' ? dialog.role : null} onclose={close} onsaved={(r, created) => saved(created ? `Cargo ${r.name} criado.` : `Cargo ${r.name} salvo.`)} />
<Modal open={dialog?.kind === 'delete'} title={`Apagar o cargo ${dialog?.kind === 'delete' ? dialog.role.name : ''}?`} submitLabel="Apagar cargo" danger {busy} {error} errorId="cargo-apagar-erro" onsubmit={remove} onclose={close}>
  <p>O cargo deixa de existir. Isso não dá para desfazer; as contas não são afetadas, porque nenhuma usa este cargo.</p>
</Modal>

<style>
  .wrap {
    padding-bottom: 48px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  h1:focus-visible {
    outline: none;
  }
  .lede {
    max-width: 66ch;
    margin: 8px 0 12px;
    color: var(--muted);
  }
  .notice {
    min-height: 1.5em;
    margin-bottom: 12px;
    color: var(--ok);
  }
  .alert {
    margin-bottom: 12px;
    color: var(--bad);
  }
  .loading {
    display: grid;
    gap: 6px;
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line);
  }
  .rows li {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px 16px;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
  }
  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    font-size: var(--text-ui);
    overflow-wrap: anywhere;
  }
  .meta,
  .perms,
  .why {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .perms {
    margin-top: 2px;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 4px;
    margin-left: -12px;
  }
  .why {
    font-style: italic;
  }

  @media (min-width: 960px) {
    .rows li {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      padding-inline: 8px;
    }
    .why {
      grid-column: 1 / -1;
      margin-top: -4px;
    }
    .acts {
      margin: 0;
    }
    .acts :global(.btn) {
      min-height: 36px;
      padding-inline: 10px;
      font-size: var(--text-sm);
    }
  }
</style>
