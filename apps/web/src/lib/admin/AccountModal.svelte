<script lang="ts">
  import { EmailSchema, NewPasswordSchema, UsernameSchema, type Account, type Role } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { apiCall } from '../api';
  import Field from '../auth/Field.svelte';
  import { messageOf } from '../auth/session';
  import Modal from './Modal.svelte';
  import SelectField from './SelectField.svelte';

  /** Criar conta (`account` nulo) ou editar nome e cargo de uma existente. */
  type Props = { open: boolean; account: Account | null; roles: Role[]; onsaved: (a: Account, created: boolean) => void; onclose: () => void };
  let { open, account, roles, onsaved, onclose }: Props = $props();

  let username = $state('');
  let displayName = $state('');
  let email = $state('');
  let password = $state('');
  let roleId = $state<number | string>(0);
  let errors = $state<{ username?: string; email?: string; displayName?: string; password?: string; roleId?: string }>({});
  let error = $state('');
  let busy = $state(false);

  const options = $derived(roles.map((r) => ({ value: r.id, label: r.name })));

  $effect(() => {
    if (!open) return;
    untrack(() => {
      username = '';
      displayName = account?.displayName ?? '';
      email = account?.email ?? '';
      password = '';
      roleId = account?.role.id ?? roles.find((r) => r.slug === 'user')?.id ?? roles[0]?.id ?? 0;
      errors = {};
      error = '';
      busy = false;
    });
  });

  const ids = { username: 'conta-usuario', email: 'conta-email', displayName: 'conta-nome', password: 'conta-senha', roleId: 'conta-cargo' } as const;

  async function submit() {
    const name = displayName.trim();
    const next: typeof errors = {};
    if (!account) {
      const u = UsernameSchema.safeParse(username);
      if (!u.success) next.username = username.trim() ? u.error.issues[0]?.message : 'Informe o usuário.';
    }
    // o e-mail só entra no corpo se mudou; a API não aceita apagá-lo
    const newEmail = EmailSchema.safeParse(email);
    const emailChanged = !!account && email.trim() !== (account.email ?? '');
    if (account && emailChanged && !newEmail.success) next.email = email.trim() ? 'Informe um e-mail válido, como nome@exemplo.com.' : 'O e-mail não pode ficar vazio.';
    if (name.length > 32) next.displayName = 'Use até 32 caracteres.';
    else if (account && !name) next.displayName = 'Informe o nome mostrado.';
    if (!account) {
      const p = NewPasswordSchema.safeParse(password);
      if (!p.success) next.password = p.error.issues[0]?.message;
    }
    if (!roles.some((r) => r.id === Number(roleId))) next.roleId = 'Escolha um cargo.';
    errors = next;
    error = '';
    const first = (Object.keys(next) as (keyof typeof ids)[])[0];
    if (first) return void document.getElementById(ids[first])?.focus();
    busy = true;
    try {
      if (!account) {
        const created = await apiCall('createAccount', { body: { username: username.trim(), displayName: name || undefined, password, roleId: Number(roleId) } });
        onsaved(created, true);
      } else {
        const body = {
          ...(name !== account.displayName && { displayName: name }),
          ...(Number(roleId) !== account.role.id && { roleId: Number(roleId) }),
          ...(emailChanged && newEmail.success && { email: newEmail.data }),
        };
        if (Object.keys(body).length === 0) return onclose();
        onsaved(await apiCall('updateAccount', { params: { id: account.id }, body }), false);
      }
    } catch (e) {
      error = messageOf(e);
      // usuário repetido: o erro é do campo
      const field = !account && /usuário/i.test(error) ? 'username' : account && /e-mail/i.test(error) ? 'email' : null;
      if (field) {
        errors = { [field]: error };
        error = '';
        document.getElementById(ids[field])?.focus();
      }
    } finally {
      busy = false;
    }
  }
</script>

<Modal {open} title={account ? `Editar a conta de ${account.displayName}` : 'Nova conta'} submitLabel={account ? 'Salvar' : 'Criar conta'} {busy} {error} errorId="conta-erro" onsubmit={submit} {onclose}>
  {#if !account}
    <Field id="conta-usuario" label="Usuário" bind:value={username} autocomplete="off" error={errors.username} hint="Letras minúsculas, números, ponto, traço ou sublinhado. É com ele que a pessoa entra." sharedError={error ? 'conta-erro' : ''} />
  {:else}
    {#if account.username}<p>Usuário: <strong>{account.username}</strong> (não muda).</p>{:else}<p>Esta conta entra só com o e-mail.</p>{/if}
    <Field id="conta-email" label="E-mail" type="email" bind:value={email} autocomplete="off" error={errors.email} hint="A pessoa também entra com ele." sharedError={error ? 'conta-erro' : ''} />
  {/if}
  <Field id="conta-nome" label={account ? 'Nome mostrado' : 'Nome mostrado (opcional)'} bind:value={displayName} autocomplete="off" error={errors.displayName} hint={account ? 'Até 32 caracteres. Vira o apelido da pessoa nas salas.' : 'Até 32 caracteres. Vazio, vale o usuário.'} sharedError={error ? 'conta-erro' : ''} />
  {#if !account}
    <Field id="conta-senha" label="Senha inicial" type="password" bind:value={password} autocomplete="new-password" error={errors.password} hint="Mínimo de 8 caracteres. A pessoa precisa trocá-la no primeiro acesso." sharedError={error ? 'conta-erro' : ''} />
  {/if}
  <SelectField id="conta-cargo" label="Cargo" bind:value={roleId} {options} error={errors.roleId} sharedError={error ? 'conta-erro' : ''} />
</Modal>
