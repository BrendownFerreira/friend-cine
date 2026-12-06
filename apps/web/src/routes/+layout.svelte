<script lang="ts">
  import '@fontsource-variable/onest';
  import '../lib/ui/tokens.css';
  import '../lib/ui/base.css';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { tick, type Snippet } from 'svelte';
  import { nickname } from '../lib/nickname';
  import Icon from '../lib/ui/Icon.svelte';
  import NicknameGate from '../lib/ui/NicknameGate.svelte';
  import { spatialNav } from '../lib/ui/spatial-nav';

  let { children }: { children: Snippet } = $props();

  let shell: HTMLElement | undefined = $state();
  let scrolled = $state(false);
  let menuOpen = $state(false);
  let changing = $state(false);
  let menuButton: HTMLButtonElement | undefined = $state();
  let menu: HTMLElement | undefined = $state();

  const path = $derived(page.url.pathname);
  const onSala = $derived(path === '/salas' || path.startsWith('/salas/') || path.startsWith('/sala/'));
  const onHome = $derived(path === '/');
  const initial = $derived(($nickname.trim()[0] ?? '?').toLocaleUpperCase('pt-BR'));
  const manage = [
    { href: '/entrada', label: 'Entrada', icon: 'inbox' },
    { href: '/fila', label: 'Fila', icon: 'queue' },
    { href: '/atividade', label: 'Atividade', icon: 'activity' },
  ] as const;
  const onManage = $derived(manage.some((m) => path.startsWith(m.href)));

  $effect(() => {
    if (shell) return spatialNav(shell);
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
      if (e.target instanceof Node && !menu?.contains(e.target) && !menuButton?.contains(e.target)) menuOpen = false;
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  });
  $effect(() => {
    menu?.addEventListener('nav:close', closeMenu);
    return () => menu?.removeEventListener('nav:close', closeMenu);
  });

  // primeira vez: sem o apelido o gate era o único foco; ao salvar, o foco vai para o conteúdo
  let firstNickname = !$nickname;
  async function closeGate() {
    changing = false;
    if (!firstNickname || !$nickname) return;
    firstNickname = false;
    await tick();
    document.getElementById('conteudo')?.focus({ preventScroll: true });
  }
  function closeMenu() {
    menuOpen = false;
    menuButton?.focus();
  }
  function toggleMenu() {
    menuOpen = !menuOpen;
    if (menuOpen) queueMicrotask(() => menu?.querySelector<HTMLElement>('a')?.focus());
  }

  // Trocou de rota: o foco volta para o conteúdo em vez de ficar num elemento que sumiu
  afterNavigate(() => {
    menuOpen = false;
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('conteudo')?.focus({ preventScroll: true });
  });
</script>

<svelte:window onscroll={() => (scrolled = window.scrollY > 8)} />

<div class="shell" bind:this={shell}>
  <a class="skip" href="#conteudo">Ir para o conteúdo</a>
  <header class:scrolled>
    <nav aria-label="Principal" class="primary">
      <a class="logo" href="/" aria-label="Friend Cine, início">Friend Cine</a>
      <a class="link" href="/" aria-current={onHome ? 'page' : undefined}>Início</a>
      <a class="link" href="/salas" aria-current={onSala ? 'page' : undefined}>Salas</a>
    </nav>

    <div class="tools">
      <div class="manage">
        <button
          bind:this={menuButton}
          class="tool"
          class:active={onManage}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="menu-gerenciar"
          aria-label="Gerenciar"
          onclick={toggleMenu}
        >
          <Icon name="manage" />
          <span class="wide">Gerenciar</span>
        </button>
        {#if menuOpen}
          <div class="menu" id="menu-gerenciar" bind:this={menu} data-nav-layer>
            {#each manage as item (item.href)}
              <a href={item.href} aria-current={path.startsWith(item.href) ? 'page' : undefined}><Icon name={item.icon} />{item.label}</a>
            {/each}
          </div>
        {/if}
      </div>

      {#if $nickname}
        <div class="me">
          <span class="avatar" aria-hidden="true">{initial}</span>
          <span class="nick wide">{$nickname}</span>
          <button class="tool trocar" type="button" aria-label={`Trocar apelido, atual: ${$nickname}`} onclick={() => (changing = true)}>
            <span class="wide">Trocar</span>
            <span class="narrow" aria-hidden="true">{initial}</span>
          </button>
        </div>
      {/if}
    </div>
  </header>

  <main id="conteudo" tabindex="-1">
    {@render children()}
  </main>
</div>

<NicknameGate open={!$nickname || changing} required={!$nickname} onclose={closeGate} />

<style>
  .shell {
    min-height: 100dvh;
  }
  .skip {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 30;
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
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    height: var(--header-h);
    padding-inline: var(--gutter);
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
  .tools,
  .me {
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
    font-size: 1.0625rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    text-decoration: none;
    white-space: nowrap;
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
    font-size: 0.9375rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    transition: color 0.15s var(--ease);
  }
  .link:hover,
  .tool:hover,
  .tool.active,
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
    border-radius: 10px;
    background: var(--surface);
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.5);
  }
  .menu a {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--tap);
    padding: 0 12px;
    border-radius: var(--radius);
    text-decoration: none;
    font-weight: 500;
  }
  .menu a:hover,
  .menu a[aria-current='page'] {
    background: var(--raised);
  }
  .me {
    gap: 8px;
    padding-left: 8px;
  }
  .avatar {
    display: none;
  }
  .nick {
    font-weight: 600;
  }
  .trocar {
    padding: 0 8px;
    font-weight: 500;
  }
  .narrow {
    display: none;
  }
  main {
    min-height: 100dvh;
  }
  main:focus-visible {
    outline: none;
  }

  @media (min-width: 720px) {
    .logo {
      margin-right: 16px;
      font-size: 1.375rem;
    }
  }

  @media (max-width: 719px) {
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
    .trocar {
      width: var(--tap);
      justify-content: center;
      padding: 0;
      border: 1px solid var(--line);
      border-radius: 50%;
      background: var(--raised);
      color: var(--text);
    }
    .narrow {
      display: inline;
    }
    .me {
      padding-left: 0;
    }
  }
</style>
