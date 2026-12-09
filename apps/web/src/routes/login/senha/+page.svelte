<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { ApiClientError } from '../../../lib/api';
  import { account } from '../../../lib/auth/actor';
  import AuthShell from '../../../lib/auth/AuthShell.svelte';
  import Field from '../../../lib/auth/Field.svelte';
  import { fieldOfPasswordError, validatePasswordChange, type PasswordErrors } from '../../../lib/auth/password-rules';
  import { changePassword, homeFor, loadSession, logout, messageOf, safeNext } from '../../../lib/auth/session';
  import Button from '../../../lib/ui/Button.svelte';

  const next = $derived(safeNext(page.url.searchParams.get('next')));
  // o destino pedido leva de volta o fragmento (`#senha=` da sala); o destino padrão, não
  const destination = () => (next ? next + location.hash : homeFor($account!));
  // `mustChangePassword` some da conta ao trocar; quem chegou obrigado continua vendo o texto de quem foi obrigado até sair da tela
  let forced = $state(false);
  let current = $state('');
  let fresh = $state('');
  let confirm = $state('');
  let errors = $state<PasswordErrors>({});
  let generic = $state('');
  let busy = $state(false);
  const inputs: Record<keyof PasswordErrors, HTMLInputElement | undefined> = $state({ current: undefined, next: undefined, confirm: undefined });

  onMount(async () => {
    await loadSession();
    if ($account === null) void goto(`/login${next ? `?next=${encodeURIComponent(next)}` : ''}${location.hash}`, { replaceState: true });
    else forced = !!$account?.mustChangePassword;
  });

  function focusFirst(e: PasswordErrors) {
    (['current', 'next', 'confirm'] as const).find((k) => e[k] && (inputs[k]?.focus(), true));
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (busy) return;
    generic = '';
    errors = validatePasswordChange(current, fresh, confirm);
    if (Object.keys(errors).length) return focusFirst(errors);
    busy = true;
    try {
      await changePassword(current, fresh);
      await goto(destination(), { replaceState: true });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 400) {
        errors = { [fieldOfPasswordError(err.message)]: err.message };
        focusFirst(errors);
      } else generic = messageOf(err);
    } finally {
      busy = false;
    }
  }

  async function leave() {
    await logout().catch(() => {});
    await goto('/login');
  }
</script>

<svelte:head><title>{forced ? 'Nova senha' : 'Trocar senha'} | Friend Cine</title></svelte:head>

<AuthShell title={forced ? 'Defina uma nova senha' : 'Trocar senha'} lead={forced ? 'Por segurança, troque a senha provisória antes de continuar.' : undefined}>
  <form onsubmit={submit} novalidate>
    <Field id="atual" label="Senha atual" type="password" bind:value={current} bind:input={inputs.current} autocomplete="current-password" error={errors.current} />
    <Field id="nova" label="Senha nova" type="password" bind:value={fresh} bind:input={inputs.next} autocomplete="new-password" error={errors.next} hint="Pelo menos 8 caracteres, diferente de “admin” e da senha atual." />
    <Field id="confirmar" label="Confirmar a senha nova" type="password" bind:value={confirm} bind:input={inputs.confirm} autocomplete="new-password" error={errors.confirm} />
    {#if generic}<p class="error" role="alert">{generic}</p>{/if}
    <Button type="submit" variant="primary" loading={busy}>Salvar a senha</Button>
  </form>

  {#snippet footer()}
    {#if forced}
      <button type="button" onclick={leave}>Sair</button>
    {:else}
      <a href={next ?? '/conta'}>Voltar</a>
    {/if}
  {/snippet}
</AuthShell>

<style>
  form {
    display: grid;
    gap: 16px;
  }
  .error {
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--bad) 45%, transparent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bad) 10%, var(--surface));
  }
</style>
