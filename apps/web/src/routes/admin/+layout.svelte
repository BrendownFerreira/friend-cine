<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { Snippet } from 'svelte';
  import AdminFrame from '../../lib/admin/AdminFrame.svelte';
  import { account } from '../../lib/auth/actor';
  import { logout } from '../../lib/auth/session';
  import Spinner from '../../lib/ui/Spinner.svelte';

  let { children }: { children: Snippet } = $props();
  let leaving = false;

  // sem sessão vai para o login (e volta para cá depois); com troca de senha pendente, vai para a troca
  $effect(() => {
    if (leaving || $account === undefined) return;
    const next = encodeURIComponent(page.url.pathname + page.url.search);
    if ($account === null) void goto(`/login?next=${next}`, { replaceState: true });
    else if ($account.mustChangePassword) void goto(`/login/senha?next=${next}`, { replaceState: true });
  });

  async function signOut() {
    leaving = true;
    await logout().catch(() => {});
    await goto('/login');
  }
</script>

<svelte:head><title>Administração | Friend Cine</title></svelte:head>

{#if $account && !$account.mustChangePassword}
  <AdminFrame account={$account} onsignout={signOut}>{@render children()}</AdminFrame>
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
