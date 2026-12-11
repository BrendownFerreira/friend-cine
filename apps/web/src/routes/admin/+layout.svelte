<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { Snippet } from 'svelte';
  import AdminFrame from '../../lib/admin/AdminFrame.svelte';
  import { canOpen, hasAdminArea } from '../../lib/admin/nav';
  import { account } from '../../lib/auth/actor';
  import { logout } from '../../lib/auth/session';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import Spinner from '../../lib/ui/Spinner.svelte';

  let { children }: { children: Snippet } = $props();
  let leaving = false;

  // sem sessão vai para o login (e volta para cá depois); com troca de senha pendente, vai para a troca; conta sem área de gestão, para o Início
  $effect(() => {
    if (leaving || $account === undefined) return;
    const next = encodeURIComponent(page.url.pathname + page.url.search);
    if ($account === null) void goto(`/login?next=${next}`, { replaceState: true });
    else if ($account.mustChangePassword) void goto(`/login/senha?next=${next}`, { replaceState: true });
    else if (!hasAdminArea($account)) void goto('/', { replaceState: true });
  });

  async function signOut() {
    leaving = true;
    await logout().catch(() => {});
    await goto('/login');
  }
</script>

<svelte:head><title>Administração | Friend Cine</title></svelte:head>

{#if $account && !$account.mustChangePassword && hasAdminArea($account)}
  <AdminFrame account={$account} onsignout={signOut}>
    {#if canOpen($account, page.url.pathname)}
      {@render children()}
    {:else}
      <h1 class="visually-hidden">Sem acesso</h1>
      <EmptyState illustration="SemAcesso" icon="lock" title="Sua conta não tem acesso a esta área" text="Peça a quem administra o Friend Cine para liberar a permissão, ou volte ao painel.">
        <Button href="/admin" variant="primary">Voltar ao painel</Button>
      </EmptyState>
    {/if}
  </AdminFrame>
{:else}
  <main id="conteudo" tabindex="-1" class="boot" aria-busy="true">
    <Spinner size={28} />
    <p>Conferindo a sessão…</p>
  </main>
{/if}

<style>
  .boot {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 12px;
    min-height: 100dvh;
    color: var(--muted);
  }
</style>
