<script lang="ts">
  import { goto } from '$app/navigation';
  import { accountLabel, type MySession } from '@friend-cine/shared';
  import { onMount, tick } from 'svelte';
  import { ApiClientError, apiCall } from '../../lib/api';
  import { account } from '../../lib/auth/actor';
  import { logout, messageOf } from '../../lib/auth/session';
  import { browserOf, dateTime } from '../../lib/admin/display';
  import Button from '../../lib/ui/Button.svelte';
  import InlineError from '../../lib/ui/InlineError.svelte';
  import Skeleton from '../../lib/ui/Skeleton.svelte';
  import TextBadge from '../../lib/ui/TextBadge.svelte';

  let name = $state($account?.displayName ?? '');
  let nameError = $state('');
  let saved = $state('');
  let saving = $state(false);
  let nameInput: HTMLInputElement | undefined = $state();

  let sessions = $state<MySession[] | null>(null);
  let loadError = $state('');
  let ended = $state('');
  let endError = $state('');
  let ending = $state<number | null>(null);
  let sessionsHeading: HTMLElement | undefined = $state();

  const dirty = $derived(name.trim() !== ($account?.displayName ?? ''));

  async function load() {
    loadError = '';
    try {
      sessions = (await apiCall('listMySessions', {})).items;
    } catch (err) {
      loadError = messageOf(err);
    }
  }
  onMount(load);

  async function saveName(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    saved = nameError = '';
    const displayName = name.trim();
    if (!displayName) return void ((nameError = 'Escreva um nome.'), nameInput?.focus());
    if (!dirty) return void (saved = 'O nome já é esse.');
    saving = true;
    try {
      const r = await apiCall('authProfile', { body: { displayName } });
      account.set(r.account);
      name = r.account.displayName;
      saved = 'Nome salvo.';
    } catch (err) {
      nameError = messageOf(err);
    } finally {
      saving = false;
    }
  }

  async function endSession(s: MySession, button: HTMLElement) {
    if (ending !== null) return;
    ending = s.id;
    ended = endError = '';
    try {
      await apiCall('endMySession', { params: { id: s.id } });
      // o botão desabilitado pelo pedido já perdeu o foco para o corpo: se a pessoa não foi para outro lugar nesse meio tempo, o foco é dela
      // para o título da seção. A recuperação global levaria ao vizinho, que aqui é "Trocar senha" ou "Sair".
      const active = document.activeElement;
      const lost = !active || active === document.body || active === button;
      ended = `Sessão encerrada: ${browserOf(s.userAgent)}.`;
      sessions = sessions?.filter((x) => x.id !== s.id) ?? null;
      await tick();
      if (lost) sessionsHeading?.focus({ preventScroll: true });
    } catch (err) {
      // outra pessoa já encerrou, ou a sessão venceu: a lista deixa de mostrá-la
      if (err instanceof ApiClientError && err.status === 404) await load();
      endError = messageOf(err);
    } finally {
      ending = null;
    }
  }

  async function signOut() {
    await logout().catch(() => {});
    await goto('/login', { replaceState: true });
  }
</script>

<svelte:head><title>Minha conta | Friend Cine</title></svelte:head>

<div class="page-top page-x account">
  <h1>Minha conta</h1>

  {#if $account}
    <section aria-labelledby="perfil">
      <h2 id="perfil">Perfil</h2>
      <form class="name" onsubmit={saveName} novalidate>
        <div class="field">
          <label for="nome">Nome</label>
          <input id="nome" bind:this={nameInput} bind:value={name} maxlength="32" autocomplete="name" aria-invalid={nameError ? 'true' : undefined} aria-describedby={nameError ? 'nome-erro' : 'nome-dica'} />
          <p id="nome-dica" class="hint">É o nome que seus amigos veem na sala e no chat.</p>
          {#if nameError}<p id="nome-erro" class="error" role="alert">{nameError}</p>{/if}
        </div>
        <Button type="submit" variant="primary" loading={saving}>Salvar nome</Button>
      </form>
      <p class="saved" role="status">{saved}</p>

      <dl class="facts">
        {#if $account.email}
          <dt>E-mail</dt>
          <dd>{$account.email}</dd>
        {/if}
        {#if $account.username}
          <dt>Usuário</dt>
          <dd>{$account.username}</dd>
        {/if}
        <dt>Cargo</dt>
        <dd>{$account.role.name}</dd>
      </dl>
    </section>

    <section aria-labelledby="senha">
      <h2 id="senha">Senha</h2>
      <p class="hint">Trocar a senha encerra a sessão dos outros aparelhos.</p>
      <Button href="/login/senha?next=/conta" variant="secondary" icon="lock">Trocar senha</Button>
    </section>

    <section aria-labelledby="aparelhos">
      <h2 id="aparelhos" tabindex="-1" bind:this={sessionsHeading}>Aparelhos conectados</h2>
      <p class="saved" role="status">{ended}</p>
      {#if endError}<p class="error" role="alert">{endError}</p>{/if}
      {#if loadError}
        <InlineError title="Não foi possível carregar os aparelhos" detail={loadError} onretry={load} />
      {:else if !sessions}
        <Skeleton />
      {:else}
        <ul class="sessions">
          {#each sessions as s (s.id)}
            <li>
              <div class="what">
                <p class="browser">
                  {browserOf(s.userAgent)}
                  {#if s.current}<TextBadge>Este aparelho</TextBadge>{/if}
                </p>
                <p class="meta">
                  {#if s.current}Entrou em {dateTime(s.createdAt)}{:else}Visto por último em {dateTime(s.lastSeenAt)}{/if}{#if s.ip}, de {s.ip}{/if}
                </p>
              </div>
              {#if !s.current}
                <Button variant="ghost" loading={ending === s.id} aria-label={`Encerrar sessão em ${browserOf(s.userAgent)}`} onclick={(e) => endSession(s, e.currentTarget)}>Encerrar</Button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <div class="leave">
      <Button variant="secondary" icon="close" onclick={signOut}>Sair de {accountLabel($account)}</Button>
    </div>
  {/if}
</div>

<style>
  .account {
    max-width: calc(680px + var(--gutter-start) + var(--gutter-end));
    margin-inline: auto;
    padding-bottom: 96px;
  }
  h1 {
    margin-bottom: 8px;
    font-size: var(--text-2xl);
    letter-spacing: -0.02em;
  }
  section {
    display: grid;
    gap: 14px;
    justify-items: start;
    margin-top: 36px;
    padding-top: 28px;
    border-top: 1px solid var(--line);
  }
  section:first-of-type {
    border-top: 0;
    padding-top: 0;
  }
  h2 {
    font-size: var(--text-lg);
    letter-spacing: -0.015em;
  }
  h2:focus-visible {
    outline: none;
  }
  .name {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 12px;
    width: 100%;
  }
  .field {
    display: grid;
    gap: 6px;
  }
  label {
    font-weight: 600;
  }
  input {
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .name :global(.btn) {
    margin-top: 28px;
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .error {
    color: var(--bad);
    font-size: var(--text-sm);
  }
  .saved {
    min-height: 1.25em;
    color: var(--ok);
    font-size: var(--text-sm);
  }
  .saved:empty {
    display: none;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 8px 24px;
    margin: 0;
  }
  .facts dt {
    color: var(--muted);
  }
  .facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .sessions {
    display: grid;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .sessions li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
  }
  .sessions li:last-child {
    border-bottom: 0;
  }
  .browser {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    font-weight: 600;
  }
  .meta {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .leave {
    margin-top: 40px;
    padding-top: 28px;
    border-top: 1px solid var(--line);
  }
  @media (max-width: 479px) {
    .name {
      grid-template-columns: 1fr;
    }
    .name :global(.btn) {
      margin-top: 0;
    }
    .sessions li {
      align-items: flex-start;
      flex-direction: column;
    }
  }
</style>
