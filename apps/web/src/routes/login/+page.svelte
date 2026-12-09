<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { ApiClientError } from '../../lib/api';
  import { account } from '../../lib/auth/actor';
  import AuthShell from '../../lib/auth/AuthShell.svelte';
  import Field from '../../lib/auth/Field.svelte';
  import { loadSession, login, safeNext } from '../../lib/auth/session';
  import Button from '../../lib/ui/Button.svelte';
  import Icon from '../../lib/ui/Icon.svelte';

  const next = $derived(safeNext(page.url.searchParams.get('next')));
  const after = (mustChange: boolean) => (mustChange ? `/login/senha?next=${encodeURIComponent(next)}` : next);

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
    if ($account && !busy) void goto(after($account.mustChangePassword), { replaceState: true });
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = '';
    limited = false;
    if (!username.trim() || !password) {
      error = 'Informe o usuário e a senha.';
      (username.trim() ? passInput : userInput)?.focus();
      return;
    }
    busy = true;
    try {
      const a = await login(username.trim(), password);
      await goto(after(a.mustChangePassword), { replaceState: true });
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

<AuthShell title="Entrar" lead="Acesso à administração do Friend Cine.">
  <p class="notice"><Icon name="alert" size={18} />Por enquanto, só a administração entra por aqui. Para assistir, não é preciso conta.</p>

  <form onsubmit={submit} novalidate>
    <Field id="usuario" label="Usuário" bind:value={username} bind:input={userInput} autocomplete="username" sharedError={error ? 'login-erro' : ''} />
    <Field id="senha" label="Senha" type="password" bind:value={password} bind:input={passInput} autocomplete="current-password" sharedError={error ? 'login-erro' : ''} />
    {#if error}
      <p id="login-erro" class="error" class:limited role="alert">
        {#if limited}<strong>Muitas tentativas.</strong>{/if}
        {error}
      </p>
    {/if}
    <Button type="submit" variant="primary" loading={busy}>Entrar</Button>
  </form>

  {#snippet footer()}
    <a href="/">Voltar ao site</a>
  {/snippet}
</AuthShell>

<style>
  form {
    display: grid;
    gap: 16px;
  }
  .notice {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .notice :global(svg) {
    flex: none;
    margin-top: 1px;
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
