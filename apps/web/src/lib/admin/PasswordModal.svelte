<script lang="ts">
  import { NewPasswordSchema, accountLabel, type Account } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { apiCall } from '../api';
  import Field from '../auth/Field.svelte';
  import { messageOf } from '../auth/session';
  import Modal from './Modal.svelte';

  /** Repor a senha de outra conta: a conta passa a trocar a senha no primeiro acesso e perde as sessões abertas. */
  type Props = { open: boolean; account: Account | null; onsaved: (a: Account) => void; onclose: () => void };
  let { open, account, onsaved, onclose }: Props = $props();

  let password = $state('');
  let fieldError = $state('');
  let error = $state('');
  let busy = $state(false);

  $effect(() => {
    if (!open) return;
    untrack(() => {
      password = '';
      fieldError = error = '';
      busy = false;
    });
  });

  async function submit() {
    if (!account) return;
    const rule = NewPasswordSchema.safeParse(password);
    fieldError = rule.success ? '' : (rule.error.issues[0]?.message ?? 'Senha inválida.');
    error = '';
    if (fieldError) return void document.getElementById('senha-nova')?.focus();
    busy = true;
    try {
      onsaved(await apiCall('resetAccountPassword', { params: { id: account.id }, body: { password } }));
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<Modal {open} title={account ? `Repor a senha de ${account.displayName}` : 'Repor a senha'} submitLabel="Repor senha" {busy} {error} errorId="senha-erro" onsubmit={submit} {onclose}>
  {#if account}<p>Conta <strong>{accountLabel(account)}</strong>. Combine a senha nova com a pessoa por um canal seguro.</p>{/if}
  <Field id="senha-nova" label="Senha nova" type="password" bind:value={password} autocomplete="new-password" error={fieldError} hint="Mínimo de 8 caracteres." sharedError={error ? 'senha-erro' : ''} />
  <p>Ao repor, as sessões abertas da conta são encerradas e a pessoa precisa trocar a senha no primeiro acesso.</p>
</Modal>
