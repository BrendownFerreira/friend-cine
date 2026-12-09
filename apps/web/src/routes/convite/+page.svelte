<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { INVITE_INVALID, accountLabel } from '@friend-cine/shared';
  import { onMount } from 'svelte';
  import { ApiClientError, apiCall } from '../../lib/api';
  import { account } from '../../lib/auth/actor';
  import AuthShell from '../../lib/auth/AuthShell.svelte';
  import Field from '../../lib/auth/Field.svelte';
  import { validateNewPassword } from '../../lib/auth/password-rules';
  import { homeFor, loadSession, logout, messageOf } from '../../lib/auth/session';
  import Button from '../../lib/ui/Button.svelte';
  import Spinner from '../../lib/ui/Spinner.svelte';

  // checking: conferindo o convite · form: formulário · invalid: o convite não vale · failed: sem resposta do servidor
  let phase = $state<'checking' | 'form' | 'invalid' | 'failed'>('checking');
  let email = $state('');
  let password = $state('');
  let confirm = $state('');
  let errors = $state<{ password?: string; confirm?: string }>({});
  let generic = $state('');
  let busy = $state(false);
  let passInput: HTMLInputElement | undefined = $state();
  let confirmInput: HTMLInputElement | undefined = $state();
  // o token vive só aqui: sai do endereço assim que é lido e nunca vai para a query, para o `next` nem para o console
  let token = '';

  // lê o token do fragmento e o apaga do endereço; roda ao abrir e quando um link novo é colado na mesma aba
  async function start() {
    password = confirm = '';
    errors = {};
    generic = '';
    token = location.hash.slice(1);
    // o fragmento já foi lido: sai da barra, do histórico e de qualquer cópia do endereço
    if (location.hash) void goto(location.pathname + location.search, { state: page.state, shallow: true, replace: true });
    await loadSession();
    await check();
  }
  onMount(start);

  async function check() {
    phase = 'checking';
    if (!token) return void (phase = 'invalid');
    try {
      email = (await apiCall('inviteCheck', { body: { token } })).email;
      phase = 'form';
    } catch (err) {
      phase = err instanceof ApiClientError && err.status === 404 ? 'invalid' : 'failed';
    }
  }

  async function leaveAndContinue() {
    await logout().catch(() => {});
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    generic = '';
    errors = validateNewPassword(password, confirm);
    if (errors.password || errors.confirm) return void (errors.password ? passInput : confirmInput)?.focus();
    busy = true;
    try {
      const { account: a } = await apiCall('authRegister', { body: { token, password } });
      account.set(a);
      password = confirm = '';
      await goto(homeFor(a), { replaceState: true });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) phase = 'invalid';
      else if (err instanceof ApiClientError && err.status === 400) {
        errors = { password: err.message };
        passInput?.focus();
      } else generic = messageOf(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onhashchange={() => location.hash.length > 1 && start()} />

<svelte:head><title>Convite | Friend Cine</title></svelte:head>

{#if phase === 'checking'}
  <AuthShell title="Conferindo o convite">
    <p class="wait" role="status"><Spinner size={20} />Só um instante…</p>
  </AuthShell>
{:else if phase === 'invalid'}
  <AuthShell title="Convite indisponível">
    <p class="problem" role="alert">{INVITE_INVALID}</p>
    {#snippet footer()}<a href="/login">Ir para o login</a>{/snippet}
  </AuthShell>
{:else if phase === 'failed'}
  <AuthShell title="Convite indisponível">
    <p class="problem" role="alert">Não foi possível conferir o convite agora. Confira a conexão e tente de novo.</p>
    <Button variant="primary" onclick={check}>Tentar de novo</Button>
  </AuthShell>
{:else if $account}
  <!-- o convite vale para outra pessoa: criar a conta troca a sessão deste aparelho, então a troca é uma escolha -->
  <AuthShell title="Criar sua conta" lead="Este convite é para {email}.">
    <p class="open">Você está com a conta <strong>{accountLabel($account)}</strong> aberta neste aparelho. Para criar a conta do convite, saia dela primeiro.</p>
    <Button variant="primary" onclick={leaveAndContinue}>Sair e continuar</Button>
    {#snippet footer()}<a href={homeFor($account!)}>Voltar ao site</a>{/snippet}
  </AuthShell>
{:else}
  <AuthShell title="Criar sua conta" lead="Você foi convidado para assistir com os amigos. Escolha uma senha para entrar.">
    <form onsubmit={submit} novalidate>
      <Field id="email" label="E-mail" type="email" bind:value={email} readonly hint="É o e-mail do convite e não muda." />
      <Field id="senha" label="Senha" type="password" bind:value={password} bind:input={passInput} autocomplete="new-password" error={errors.password} hint="Pelo menos 8 caracteres, diferente de “admin”." />
      <Field id="repita" label="Repita a senha" type="password" bind:value={confirm} bind:input={confirmInput} autocomplete="new-password" error={errors.confirm} />
      {#if generic}<p class="problem" role="alert">{generic}</p>{/if}
      <Button type="submit" variant="primary" loading={busy}>Criar conta</Button>
    </form>
    {#snippet footer()}<a href="/login">Já tenho conta</a>{/snippet}
  </AuthShell>
{/if}

<style>
  form {
    display: grid;
    gap: 16px;
  }
  .wait {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--muted);
  }
  .open {
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  .problem {
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--bad) 45%, transparent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bad) 10%, var(--surface));
  }
</style>
