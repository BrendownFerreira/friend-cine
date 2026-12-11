<script lang="ts">
  import Logo from '../lib/brand/Logo.svelte';
  import '@fontsource-variable/onest';
  import '../lib/ui/tokens.css';
  import '../lib/ui/base.css';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount, type Snippet } from 'svelte';
  import { hasAdminArea } from '../lib/admin/nav';
  import { startProgressSync } from '../lib/assistir/sync';
  import { account } from '../lib/auth/actor';
  import { isBare, loadSession, loginRedirect, logout } from '../lib/auth/session';
  import Icon from '../lib/ui/Icon.svelte';
  import Spinner from '../lib/ui/Spinner.svelte';
  import { spatialNav } from '../lib/ui/spatial-nav';

  let { children }: { children: Snippet } = $props();

  let shell: HTMLElement | undefined = $state();
  let scrolled = $state(false);
  let menuOpen = $state<'me' | null>(null);
  let menuButton: HTMLElement | undefined;

  const path = $derived(page.url.pathname);
  const onSala = $derived(path === '/salas' || path.startsWith('/salas/') || path.startsWith('/sala/'));
  // contrato com a área do player: em sala e assistir, abaixo de 720 px o cabeçalho rola com a página
  const onPlayer = $derived(path.startsWith('/sala/') || path.startsWith('/assistir/'));
  const onHome = $derived(path === '/');
  const onCatalog = $derived(path.startsWith('/catalogo'));
  const initial = $derived(($account?.displayName.trim()[0] ?? '?').toLocaleUpperCase('pt-BR'));
  // as telas de entrada e o /admin têm moldura própria: sem o cabeçalho do site
  const bare = $derived(isBare(path));
  // o site só se desenha com a conta carregada e sem troca de senha pendente; nenhum pedido sai antes
  const ready = $derived(!!$account && !$account.mustChangePassword);

  onMount(() => {
    // o apelido por aparelho acabou: a conta dá o nome
    try {
      localStorage.removeItem('friend-cine:nickname');
    } catch {
      /* sem armazenamento: nada a limpar */
    }
    // a cópia do progresso da conta se junta com a do servidor assim que a sessão carrega
    const stop = startProgressSync();
    void loadSession();
    return stop;
  });
  // sem sessão, toda tela do site leva ao login e volta (o /admin cuida do próprio redirecionamento)
  $effect(() => {
    if ($account === undefined || isBare(path)) return;
    if ($account === null) void goto(loginRedirect(page.url), { replaceState: true });
    else if ($account.mustChangePassword) void goto(`/login/senha?next=${encodeURIComponent(path + page.url.search)}${page.url.hash}`, { replaceState: true });
  });
  $effect(() => {
    if (shell && !bare && ready) return spatialNav(shell);
  });
  $effect(() => {
    document.documentElement.toggleAttribute('data-rota-player', onPlayer);
    return () => document.documentElement.removeAttribute('data-rota-player');
  });
  // ?tv=1 liga o layout de 10 pés e vale pela sessão (a mesma regra vale sozinha em telas de TV)
  $effect(() => {
    let tv = page.url.searchParams.get('tv') === '1';
    try {
      if (tv) sessionStorage.setItem('friend-cine:tv', '1');
      else tv = sessionStorage.getItem('friend-cine:tv') === '1';
    } catch {
      /* sem armazenamento: vale só enquanto o parâmetro estiver na URL */
    }
    document.documentElement.toggleAttribute('data-tv', tv);
  });
  $effect(() => {
    if (!menuOpen) return;
    const away = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('[data-menu]'))) menuOpen = null;
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  });
  function navClose(node: HTMLElement) {
    node.addEventListener('nav:close', closeMenu);
    return { destroy: () => node.removeEventListener('nav:close', closeMenu) };
  }

  function closeMenu() {
    menuOpen = null;
    menuButton?.focus();
  }
  function toggleMenu(which: 'me', e: MouseEvent) {
    menuButton = e.currentTarget as HTMLElement;
    menuOpen = menuOpen === which ? null : which;
    if (menuOpen) queueMicrotask(() => menuButton?.parentElement?.querySelector<HTMLElement>('.menu a, .menu button')?.focus());
  }
  async function signOut() {
    menuOpen = null;
    await logout().catch(() => {});
    await goto('/login', { replaceState: true });
  }

  // Trocou de rota: o foco volta para o conteúdo em vez de ficar num elemento que sumiu
  afterNavigate(() => {
    menuOpen = null;
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('conteudo')?.focus({ preventScroll: true });
  });
</script>

<svelte:window onscroll={() => (scrolled = window.scrollY > 8)} />

<div class="shell" bind:this={shell}>
  {#if bare}
    {@render children()}
  {:else if !ready}
    <main id="conteudo" tabindex="-1" aria-busy="true">
      <div class="boot" role="status"><Spinner size={28} /><p>Conferindo a sessão…</p></div>
    </main>
  {:else}
    <a class="skip" href="#conteudo">Ir para o conteúdo</a>
    <header class:scrolled>
      <nav aria-label="Principal" class="primary">
        <a class="logo" href="/" aria-label="Friend Cine, início">
          <span class="logo-wide"><Logo variant="horizontal" size={128} /></span>
          <span class="logo-compact"><Logo variant="symbol" size={32} /></span>
        </a>
        <a class="link home-link" href="/" aria-current={onHome ? 'page' : undefined}>Início</a>
        <a class="link" href="/catalogo" aria-current={onCatalog ? 'page' : undefined}>Catálogo</a>
        <a class="link" href="/salas" aria-current={onSala ? 'page' : undefined}>Salas</a>
      </nav>

      <div class="tools">
        {#if $account}
          {#if hasAdminArea($account)}
            <a class="tool" href="/admin" aria-label="Administração">
              <Icon name="manage" />
              <span class="wide">Administração</span>
            </a>
          {/if}
          <div class="manage me" data-menu>
            <button class="tool profile" type="button" aria-expanded={menuOpen === 'me'} aria-controls="menu-eu" aria-label={`Menu de ${$account.displayName}`} onclick={(e) => toggleMenu('me', e)}>
              <span class="avatar" aria-hidden="true">{initial}</span>
              <span class="nick wide">{$account.displayName}</span>
            </button>
            {#if menuOpen === 'me'}
              <div class="menu" id="menu-eu" data-nav-layer use:navClose>
                <a href="/conta"><Icon name="user" />Minha conta</a>
                <button type="button" onclick={signOut}><Icon name="close" />Sair</button>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </header>

    <main id="conteudo" tabindex="-1">
      {@render children()}
    </main>
  {/if}
</div>

<style>
  .shell {
    min-height: 100dvh;
  }
  .skip {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: var(--z-modal);
    padding: 10px 16px;
    border-radius: var(--radius);
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 700;
    transform: translateY(-200%);
  }
  .skip:focus-visible {
    transform: none;
  }
  header {
    position: fixed;
    inset: 0 0 auto;
    z-index: var(--z-header);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    height: var(--header-h);
    padding-top: var(--safe-top);
    padding-inline: var(--gutter-start) var(--gutter-end);
    background: linear-gradient(to bottom, rgb(10 14 23 / 0.85), transparent);
    transition:
      background-color 0.25s var(--ease),
      backdrop-filter 0.25s var(--ease);
  }
  header.scrolled {
    background: color-mix(in srgb, var(--bg) 88%, transparent);
    backdrop-filter: blur(14px);
    box-shadow: 0 1px 0 var(--line);
  }
  .primary,
  .tools {
    display: flex;
    align-items: center;
  }
  .primary {
    gap: 4px;
  }
  .logo {
    display: inline-flex;
    align-items: center;
    min-height: var(--tap);
    margin-right: 8px;
    text-decoration: none;
    white-space: nowrap;
  }
  .logo-wide, .logo-compact {
    line-height: 0;
  }
  .logo-compact {
    display: none;
  }
  @media (width < 400px) {
    .logo-wide { display: none; }
    .logo-compact { display: inline-flex; }
  }
  .link,
  .tool {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: var(--tap);
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--muted);
    font-size: var(--text-ui);
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    transition: color 0.15s var(--ease);
  }
  .link:hover,
  .tool:hover,
  .link[aria-current='page'] {
    color: var(--text);
  }
  .link[aria-current='page'] {
    text-decoration: underline;
    text-decoration-color: var(--accent);
    text-decoration-thickness: 3px;
    text-underline-offset: 8px;
  }
  .tools {
    gap: 4px;
  }
  /* celular estreito: o logo já leva ao início, e os três destinos cabem sem empurrar o perfil */
  @media (max-width: 479px) {
    .home-link {
      display: none;
    }
    .link,
    .tool {
      padding: 0 8px;
    }
  }
  .manage {
    position: relative;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    display: grid;
    min-width: 200px;
    padding: 6px;
    border: 1px solid var(--line);
    z-index: var(--z-menu);
    border-radius: var(--radius-md);
    background: var(--surface);
    box-shadow: var(--shadow-float);
  }
  .menu a,
  .menu button {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--tap);
    padding: 0 12px;
    border-radius: var(--radius);
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-weight: 500;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }
  .menu a:hover,
  .menu button:hover {
    background: var(--raised);
  }
  .profile {
    padding: 0 6px;
  }
  .avatar {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: var(--radius-pill);
    background: var(--raised);
    border: 1px solid var(--line);
    color: var(--text);
    font-weight: 700;
  }
  .nick {
    color: var(--text);
  }
  main {
    min-height: 100dvh;
  }
  main:focus-visible {
    outline: none;
  }
  .boot {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 12px;
    min-height: 100dvh;
    color: var(--muted);
  }

  @media (min-width: 720px) {
    .logo {
      margin-right: 16px;
    }
  }

  @media (max-width: 719px) {
    /* sala e assistir: o vídeo ocupa o topo, então a barra rola junto em vez de ficar sobre ele */
    :global(html[data-rota-player]) header {
      position: absolute;
    }
    .wide {
      display: none;
    }
    .tool {
      min-width: var(--tap);
      justify-content: center;
    }
    .link {
      padding: 0 8px;
    }
  }
</style>
