<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { SessionAccount } from '@friend-cine/shared';
  import { onMount } from 'svelte';
  import { ApiClientError } from '../../lib/api';
  import { account } from '../../lib/auth/actor';
  import AuthShell from '../../lib/auth/AuthShell.svelte';
  import Field from '../../lib/auth/Field.svelte';
  import { homeFor, loadSession, login, safeNext } from '../../lib/auth/session';
  import Button from '../../lib/ui/Button.svelte';

  const next = $derived(safeNext(page.url.searchParams.get('next')));
  // o destino pedido leva o fragmento de volta (a senha da sala, `#senha=`: ele nunca foi para o servidor); o destino padrão, não
  const hash = () => (next ? location.hash : '');
  const after = (a: SessionAccount) =>
    a.mustChangePassword ? `/login/senha?next=${encodeURIComponent(next ?? homeFor(a))}${hash()}` : `${next ?? homeFor(a)}${hash()}`;

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state('');
  let limited = $state(false);
  let userInput: HTMLInputElement | undefined = $state();
  let passInput: HTMLInputElement | undefined = $state();

  // quem já tem sessão não precisa de formulário
  onMount(async () => {
    await loadSession();
    if ($account && !busy) void goto(after($account), { replaceState: true });
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = '';
    limited = false;
    if (!username.trim() || !password) {
      error = 'Informe o e-mail ou usuário e a senha.';
      (username.trim() ? passInput : userInput)?.focus();
      return;
    }
    busy = true;
    try {
      const a = await login(username.trim(), password);
      await goto(after(a), { replaceState: true });
    } catch (err) {
      limited = err instanceof ApiClientError && err.status === 429;
      error = err instanceof ApiClientError ? err.message : 'Não foi possível entrar. Tente de novo.';
      password = '';
      passInput?.focus();
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Entrar | Friend Cine</title></svelte:head>

<AuthShell title="Entrar" lead="Entre para assistir com seus amigos.">
  <form onsubmit={submit} novalidate>
    <Field id="usuario" label="E-mail ou usuário" bind:value={username} bind:input={userInput} autocomplete="username" sharedError={error ? 'login-erro' : ''} />
    <Field id="senha" label="Senha" type="password" bind:value={password} bind:input={passInput} autocomplete="current-password" sharedError={error ? 'login-erro' : ''} />
    {#if error}
      <p id="login-erro" class="error" class:limited role="alert">
        {#if limited}<strong>Muitas tentativas.</strong>{/if}
        {error}
      </p>
    {/if}
    <Button type="submit" variant="primary" loading={busy}>Entrar</Button>
  </form>

  <details class="forgot">
    <summary>Esqueci a senha</summary>
    <p>Peça a quem te convidou um link de redefinição de senha.</p>
  </details>
</AuthShell>

<style>
  form {
    display: grid;
    gap: 16px;
  }
  .forgot {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .forgot summary {
    display: flex;
    align-items: center;
    min-height: var(--tap);
    cursor: pointer;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .forgot summary:hover {
    color: var(--text);
  }
  .forgot p {
    padding-bottom: 8px;
  }
  .error {
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--bad) 45%, transparent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bad) 10%, var(--surface));
    color: var(--text);
  }
  .limited {
    border-color: color-mix(in srgb, var(--warn) 55%, transparent);
    background: color-mix(in srgb, var(--warn) 12%, var(--surface));
  }
</style>
