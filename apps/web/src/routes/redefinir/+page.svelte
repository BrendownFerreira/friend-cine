<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { RESET_INVALID } from '@friend-cine/shared';
  import { onMount } from 'svelte';
  import { ApiClientError, apiCall } from '../../lib/api';
  import { account } from '../../lib/auth/actor';
  import AuthShell from '../../lib/auth/AuthShell.svelte';
  import Field from '../../lib/auth/Field.svelte';
  import { validateNewPassword } from '../../lib/auth/password-rules';
  import { loadSession, logout, messageOf } from '../../lib/auth/session';
  import Button from '../../lib/ui/Button.svelte';
  import Spinner from '../../lib/ui/Spinner.svelte';

  // checking: conferindo o link · form: formulário · invalid: o link não vale · failed: sem resposta do servidor · done: senha trocada
  let phase = $state<'checking' | 'form' | 'invalid' | 'failed' | 'done'>('checking');
  let label = $state('');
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
    if (location.hash) void goto(location.pathname + location.search, { state: page.state, shallow: true, replace: true });
    await loadSession();
    await check();
  }
  onMount(start);

  async function check() {
    phase = 'checking';
    if (!token) return void (phase = 'invalid');
    try {
      label = (await apiCall('resetCheck', { body: { token } })).account;
      phase = 'form';
    } catch (err) {
      phase = err instanceof ApiClientError && err.status === 404 ? 'invalid' : 'failed';
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    generic = '';
    errors = validateNewPassword(password, confirm);
    if (errors.password || errors.confirm) return void (errors.password ? passInput : confirmInput)?.focus();
    busy = true;
    try {
      await apiCall('authReset', { body: { token, password } });
      password = confirm = '';
      phase = 'done';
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

  // quem abriu o link com outra conta aberta neste aparelho sai antes de entrar com a senha nova
  async function signInAgain() {
    await logout().catch(() => {});
    await goto('/login', { replaceState: true });
  }
</script>

<svelte:window onhashchange={() => location.hash.length > 1 && start()} />

<svelte:head><title>Redefinir senha | Friend Cine</title></svelte:head>

{#if phase === 'checking'}
  <AuthShell title="Conferindo o link">
    <p class="wait" role="status"><Spinner size={20} />Só um instante…</p>
  </AuthShell>
{:else if phase === 'invalid'}
  <AuthShell title="Link indisponível">
    <p class="problem" role="alert">{RESET_INVALID}</p>
    {#snippet footer()}<a href="/login">Ir para o login</a>{/snippet}
  </AuthShell>
{:else if phase === 'failed'}
  <AuthShell title="Link indisponível">
    <p class="problem" role="alert">Não foi possível conferir o link agora. Confira a conexão e tente de novo.</p>
    <Button variant="primary" onclick={check}>Tentar de novo</Button>
  </AuthShell>
{:else if phase === 'done'}
  <AuthShell title="Senha trocada">
    <p role="status">Senha trocada. Entre com a senha nova.</p>
    {#if $account}
      <Button variant="primary" onclick={signInAgain}>Entrar</Button>
    {:else}
      <Button variant="primary" href="/login">Entrar</Button>
    {/if}
  </AuthShell>
{:else}
  <AuthShell title="Nova senha" lead="Escolha a senha nova desta conta. Os aparelhos em que ela estava conectada saem.">
    <form onsubmit={submit} novalidate>
      <Field id="conta" label="Conta" bind:value={label} readonly />
      <Field id="senha" label="Senha nova" type="password" bind:value={password} bind:input={passInput} autocomplete="new-password" error={errors.password} hint="Pelo menos 8 caracteres, diferente de “admin”." />
      <Field id="repita" label="Repita a senha" type="password" bind:value={confirm} bind:input={confirmInput} autocomplete="new-password" error={errors.confirm} />
      {#if generic}<p class="problem" role="alert">{generic}</p>{/if}
      <Button type="submit" variant="primary" loading={busy}>Salvar senha</Button>
    </form>
    {#snippet footer()}<a href="/login">Voltar ao login</a>{/snippet}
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
  .problem {
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--bad) 45%, transparent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bad) 10%, var(--surface));
  }
</style>
