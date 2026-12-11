<script lang="ts">
  import Logo from '../brand/Logo.svelte';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import type { SessionAccount } from '@friend-cine/shared';
  import type { Snippet } from 'svelte';
  import Icon from '../ui/Icon.svelte';
  import { isCurrent, visibleNav } from './nav';

  /** Moldura do /admin: lateral no desktop, gaveta no celular. As páginas entram em `children`, dentro do <main>. */
  type Props = { account: SessionAccount; onsignout: () => void; children: Snippet };
  let { account, onsignout, children }: Props = $props();

  let drawer: HTMLDialogElement | undefined = $state();
  let opener: HTMLElement | undefined;
  const items = $derived(visibleNav(account));
  const path = $derived(page.url.pathname);

  function open(e: MouseEvent) {
    opener = e.currentTarget as HTMLElement;
    drawer?.showModal();
  }
  function close() {
    drawer?.close();
    opener?.focus();
  }
  afterNavigate(() => drawer?.open && drawer.close());
  // a gaveta aberta e a tela alargada (girar o aparelho): a lateral já aparece, então a gaveta fecha
  $effect(() => {
    const wide = matchMedia('(min-width: 960px)');
    const onChange = () => wide.matches && drawer?.open && drawer.close();
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  });
</script>

{#snippet menu(prefix: string)}
  <nav aria-label={prefix === 'g' ? 'Administração, gaveta' : 'Administração'}>
    <ul>
      {#each items as item (item.href)}
        <li>
          <a href={item.href} aria-current={isCurrent(path, item.href) ? 'page' : undefined}><Icon name={item.icon} size={18} />{item.label}</a>
        </li>
      {/each}
    </ul>
  </nav>
  <div class="who">
    <p class="name">{account.displayName}</p>
    <p class="role">{account.role.name}</p>
    <ul class="actions">
      <li><a href="/"><Icon name="home" size={18} />Voltar ao site</a></li>
      <li><a href="/login/senha"><Icon name="lock" size={18} />Trocar senha</a></li>
      <li><button type="button" onclick={onsignout}><Icon name="close" size={18} />Sair</button></li>
    </ul>
  </div>
{/snippet}

<div class="frame">
  <a class="skip" href="#conteudo">Ir para o conteúdo</a>

  <header class="topbar">
    <button type="button" class="burger" aria-haspopup="dialog" aria-controls="gaveta" onclick={open}><Icon name="queue" />Menu</button>
    <p class="brand"><Logo size={104} /> <span>Administração</span></p>
  </header>

  <aside class="side">
    <p class="brand"><Logo size={104} /> <span>Administração</span></p>
    {@render menu('s')}
  </aside>

  <dialog id="gaveta" bind:this={drawer} aria-label="Menu da administração" data-nav-layer onclick={(e) => e.target === drawer && close()} oncancel={(e) => (e.preventDefault(), close())}>
    <div class="drawer">
      <div class="drawer-head">
        <p class="brand"><Logo size={104} /> <span>Administração</span></p>
        <button type="button" class="x" aria-label="Fechar o menu" onclick={close}><Icon name="close" /></button>
      </div>
      {@render menu('g')}
    </div>
  </dialog>

  <main id="conteudo" class="admin-main" tabindex="-1">
    {@render children()}
  </main>
</div>

<style>
  /* as telas migradas calculam o espaço do topo e da lateral por estas medidas: sem o cabeçalho do site, só a barra do celular conta */
  .frame {
    --empty-illustration-size: 7.5rem;
    --header-h: calc(56px + var(--safe-top));
    --frame-side: 0px;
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
  .brand {
    line-height: 1.2;
  }
  .brand span {
    display: block;
    color: var(--muted);
    font-size: var(--text-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  /* celular: barra no topo e gaveta; a lateral fica escondida */
  .topbar {
    position: sticky;
    top: 0;
    z-index: var(--z-header);
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: calc(56px + var(--safe-top));
    padding: var(--safe-top) var(--gutter-end) 0 var(--gutter-start);
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .topbar .brand {
    display: flex;
    align-items: center;
  }
  .topbar .brand span {
    display: inline;
    margin-left: 6px;
  }
  .burger {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    font-weight: 600;
    cursor: pointer;
  }
  .side {
    display: none;
  }
  .admin-main {
    min-width: 0;
    padding: 20px var(--gutter-end) 64px var(--gutter-start);
  }
  .admin-main:focus-visible {
    outline: none;
  }

  dialog {
    width: min(320px, 86vw);
    max-width: none;
    height: 100dvh;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    border-right: 1px solid var(--line);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-modal);
  }
  dialog::backdrop {
    background: rgb(5 8 14 / 0.72);
  }
  .drawer {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-height: 100%;
    padding: calc(12px + var(--safe-top)) 12px calc(12px + var(--safe-bottom));
  }
  .drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-left: 8px;
  }
  .x {
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    border: 0;
    border-radius: var(--radius);
    background: none;
    cursor: pointer;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  nav a,
  .actions a,
  .actions button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: var(--tap);
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--muted);
    font-size: var(--text-ui);
    font-weight: 600;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }
  nav a:hover,
  .actions a:hover,
  .actions button:hover {
    background: var(--raised);
    color: var(--text);
  }
  nav a[aria-current='page'] {
    background: var(--raised);
    color: var(--text);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .who {
    margin-top: auto;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  .name {
    padding: 0 12px;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .role {
    margin-bottom: 8px;
    padding: 0 12px;
    color: var(--muted);
    font-size: var(--text-sm);
  }

  @media (min-width: 960px) {
    .frame {
      --header-h: 0px;
      --frame-side: 232px;
      display: grid;
      grid-template-columns: 232px minmax(0, 1fr);
    }
    .topbar,
    dialog {
      display: none;
    }
    .side {
      position: sticky;
      top: 0;
      display: flex;
      flex-direction: column;
      gap: 16px;
      height: 100dvh;
      padding: 16px 12px;
      overflow-y: auto;
      border-right: 1px solid var(--line);
      background: var(--surface);
    }
    .side .brand {
      padding: 4px 12px;
    }
    /* painel de gestão: mais denso que o site */
    nav a,
    .actions a,
    .actions button {
      min-height: 38px;
    }
    .admin-main {
      padding: 28px 32px 80px;
    }
  }
</style>
