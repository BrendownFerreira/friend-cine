<script lang="ts">
  import { PERMISSIONS, type Permission, type Role } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { apiCall } from '../api';
  import Field from '../auth/Field.svelte';
  import { messageOf } from '../auth/session';
  import Modal from './Modal.svelte';
  import { PERMISSION_GROUPS, PERMISSION_INFO } from './permissions';

  /** Criar cargo (`role` nulo) ou editar um existente. Cargo de sistema não muda de nome; o `admin` tem as permissões travadas. */
  type Props = { open: boolean; role: Role | null; onsaved: (r: Role, created: boolean) => void; onclose: () => void };
  let { open, role, onsaved, onclose }: Props = $props();

  let name = $state('');
  let selected = $state<Permission[]>([]);
  let nameError = $state('');
  let error = $state('');
  let busy = $state(false);

  const locked = $derived(role?.slug === 'admin');

  $effect(() => {
    if (!open) return;
    untrack(() => {
      name = role?.name ?? '';
      selected = role ? [...role.permissions] : [];
      nameError = error = '';
      busy = false;
    });
  });

  async function submit() {
    const trimmed = name.trim();
    nameError = role?.system ? '' : !trimmed ? 'Informe o nome do cargo.' : trimmed.length > 64 ? 'Use até 64 caracteres.' : '';
    error = '';
    if (nameError) return void document.getElementById('cargo-nome')?.focus();
    const permissions = PERMISSIONS.filter((p) => selected.includes(p));
    busy = true;
    try {
      if (!role) onsaved(await apiCall('createRole', { body: { name: trimmed, permissions } }), true);
      else onsaved(await apiCall('updateRole', { params: { id: role.id }, body: { ...(!role.system && trimmed !== role.name && { name: trimmed }), permissions } }), false);
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<Modal {open} title={role ? (locked ? `Permissões de ${role.name}` : `Editar o cargo ${role.name}`) : 'Novo cargo'} submitLabel={locked ? '' : role ? 'Salvar' : 'Criar cargo'} {busy} {error} errorId="cargo-erro" onsubmit={submit} {onclose}>
  {#if role?.system}
    <p>Cargo de sistema: o nome <strong>{role.name}</strong> não muda.</p>
  {:else}
    <Field id="cargo-nome" label="Nome do cargo" bind:value={name} autocomplete="off" error={nameError} hint="Até 64 caracteres. Ex.: Curadoria." sharedError={error ? 'cargo-erro' : ''} />
  {/if}
  {#if locked}<p>O cargo Administrador sempre tem todas as permissões: elas não podem ser tiradas.</p>{/if}
  <fieldset>
    <legend>Permissões</legend>
    {#each PERMISSION_GROUPS as g (g.title)}
      <div class="group" role="group" aria-label={g.title}>
        <h3>{g.title}</h3>
        {#each g.items as p (p)}
          <div class="perm">
            <label><input type="checkbox" value={p} bind:group={selected} disabled={locked} aria-describedby="perm-{p}" /><span>{PERMISSION_INFO[p].label}</span></label>
            <small id="perm-{p}">{PERMISSION_INFO[p].text}</small>
          </div>
        {/each}
      </div>
    {/each}
  </fieldset>
</Modal>

<style>
  fieldset {
    display: grid;
    gap: 14px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    padding: 0;
    font-weight: 600;
  }
  .group {
    display: grid;
    gap: 2px;
  }
  h3 {
    margin-bottom: 4px;
    color: var(--muted);
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .perm {
    display: grid;
    padding-left: 34px;
  }
  .perm label {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--tap);
    margin-left: -34px;
    font-weight: 600;
  }
  input[type='checkbox'] {
    flex: none;
    width: 22px;
    height: 22px;
    margin: 0 2px;
    accent-color: var(--accent);
  }
  small {
    margin-top: -8px;
    padding-bottom: 6px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
</style>
