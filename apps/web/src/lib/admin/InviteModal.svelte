<script lang="ts">
  import { EmailSchema, type Invite, type Role } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import Field from '../auth/Field.svelte';
  import { messageOf } from '../auth/session';
  import Modal from './Modal.svelte';
  import SelectField from './SelectField.svelte';

  /**
   * Convidar por e-mail. `roles` só vem cheio para quem escolhe o cargo (`canChooseRole`); sem lista, o convite vai para o
   * Usuário e o campo não existe. O token da resposta sai pelo `oncreated` e não fica aqui.
   */
  type Props = { open: boolean; roles: Role[]; oncreated: (invite: Invite, token: string) => void; onclose: () => void };
  let { open, roles, oncreated, onclose }: Props = $props();

  let email = $state('');
  let roleId = $state<number | string>(0);
  let emailError = $state('');
  let error = $state('');
  let busy = $state(false);

  const options = $derived(roles.map((r) => ({ value: r.id, label: r.name })));

  $effect(() => {
    if (!open) return;
    untrack(() => {
      email = '';
      roleId = roles.find((r) => r.slug === 'user')?.id ?? roles[0]?.id ?? 0;
      emailError = error = '';
      busy = false;
    });
  });

  async function submit() {
    const parsed = EmailSchema.safeParse(email);
    emailError = parsed.success ? '' : email.trim() ? 'Informe um e-mail válido, como nome@exemplo.com.' : 'Informe o e-mail.';
    error = '';
    if (!parsed.success) return void document.getElementById('convite-email')?.focus();
    busy = true;
    try {
      const { invite, token } = await apiCall('createInvite', { body: { email: parsed.data, ...(roles.length > 0 && { roleId: Number(roleId) }) } });
      oncreated(invite, token);
    } catch (e) {
      // e-mail que já é conta: o erro é do campo
      if (e instanceof ApiClientError && e.status === 409) {
        emailError = messageOf(e);
        document.getElementById('convite-email')?.focus();
      } else error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<Modal {open} title="Convidar" submitLabel="Criar convite" {busy} {error} errorId="convite-erro" onsubmit={submit} {onclose}>
  <Field id="convite-email" label="E-mail" type="email" bind:value={email} autocomplete="off" error={emailError} hint="O convite vale só para este e-mail, por 7 dias." sharedError={error ? 'convite-erro' : ''} />
  {#if roles.length > 0}
    <SelectField id="convite-cargo" label="Cargo" bind:value={roleId} {options} sharedError={error ? 'convite-erro' : ''} />
  {/if}
</Modal>
