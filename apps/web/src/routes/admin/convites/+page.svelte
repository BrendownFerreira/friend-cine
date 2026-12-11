<script lang="ts">
  import type { Invite } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import { apiCall } from '../../../lib/api';
  import { dateTime } from '../../../lib/admin/display';
  import InviteModal from '../../../lib/admin/InviteModal.svelte';
  import { INVITE_STATE_LABEL, canChooseRole, inviteActions, inviteLink } from '../../../lib/admin/invites';
  import LinkModal from '../../../lib/admin/LinkModal.svelte';
  import { createLoad } from '../../../lib/admin/load.svelte';
  import Modal from '../../../lib/admin/Modal.svelte';
  import { account as me } from '../../../lib/auth/actor';
  import { messageOf } from '../../../lib/auth/session';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  const invites = createLoad(() => apiCall('listInvites', {}));
  // a lista de cargos pede accounts.manage: quem só convida não a lê e convida para o Usuário
  const roles = createLoad(() => (canChooseRole($me) ? apiCall('listRoles', {}) : Promise.resolve({ items: [] })));
  const items = $derived(invites.state.data?.items ?? []);
  const loadError = $derived(invites.state.error || roles.state.error);
  const loading = $derived(invites.state.loading || roles.state.loading);
  const reload = () => Promise.all([invites.reload(), roles.reload()]);

  let creating = $state(false);
  let revoking = $state<Invite | null>(null);
  // o link só existe aqui, enquanto a janela está aberta
  let shown = $state<{ invite: Invite; link: string; title: string } | null>(null);
  let notice = $state('');
  let busy = $state(false);
  let error = $state('');
  let title: HTMLHeadingElement | undefined = $state();

  const until = (i: Invite) => `Vale até ${dateTime(i.expiresAt)}, só para ${i.email}.`;

  // a janela de criar fecha e só então abre a do link: assim o foco volta ao botão que abriu a primeira
  async function reveal(invite: Invite, token: string, heading: string) {
    creating = false;
    await tick();
    shown = { invite, link: inviteLink(token), title: heading };
    void invites.reload();
  }

  async function renew(i: Invite) {
    error = notice = '';
    try {
      const out = await apiCall('renewInvite', { params: { id: i.id } });
      await reveal(out.invite, out.token, 'Convite gerado de novo');
    } catch (e) {
      notice = '';
      error = messageOf(e);
    }
  }

  async function revoke() {
    const i = revoking;
    if (!i) return;
    busy = true;
    error = '';
    try {
      await apiCall('revokeInvite', { params: { id: i.id } });
      revoking = null;
      await invites.reload();
      notice = `Convite para ${i.email} revogado. O link não vale mais.`;
      await tick();
      title?.focus(); // o botão "Revogar" da linha sumiu: o foco vai ao título
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Convites | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <header class="head">
    <h1 bind:this={title} tabindex="-1">Convites</h1>
    <Button variant="primary" icon="mail" onclick={() => ((error = notice = ''), (creating = true))} disabled={loading || !!loadError}>Convidar</Button>
  </header>
  <p class="lede">Só entra no Friend Cine quem foi convidado. Cada convite é um link de uso único, ligado a um e-mail: crie, copie e mande à pessoa.</p>
  <p class="notice" role="status">{notice}</p>
  {#if error && !revoking}<p class="alert" role="alert">{error}</p>{/if}

  {#if loading}
    <div class="loading" aria-busy="true" aria-label="Carregando os convites">
      {#each [0, 1, 2, 3] as i (i)}<Skeleton height="56px" />{/each}
    </div>
  {:else if loadError && !invites.state.data}
    <ErrorState message={loadError} onretry={reload} />
  {:else if items.length === 0}
    <EmptyState illustration="ListaVazia" icon="mail" title="Nenhum convite ainda." text="Crie o primeiro em Convidar." />
  {:else}
    {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
    <div class="cols" aria-hidden="true"><span>E-mail</span><span>Cargo</span><span>Convidado por</span><span>Validade</span><span>Estado</span><span></span></div>
    <ul class="rows">
      {#each items as i (i.id)}
        <li>
          <p class="mail">{i.email}</p>
          <p class="cell"><span class="k">Cargo: </span>{i.role?.name ?? 'Cargo apagado'}</p>
          <p class="cell"><span class="k">Convidado por: </span>{i.invitedBy ?? 'Conta apagada'}</p>
          <p class="cell"><span class="k">Validade: </span><time datetime={i.expiresAt}>{dateTime(i.expiresAt)}</time></p>
          <p class="cell"><span class="k">Estado: </span><span class="state {i.state}">{INVITE_STATE_LABEL[i.state]}</span></p>
          <div class="acts">
            {#each inviteActions(i) as action (action)}
              {#if action === 'revoke'}
                <Button variant="ghost" aria-label={`Revogar o convite de ${i.email}`} onclick={() => ((error = notice = ''), (revoking = i))}>Revogar</Button>
              {:else}
                <Button variant="ghost" aria-label={`Gerar de novo o convite de ${i.email}`} onclick={() => renew(i)}>Gerar de novo</Button>
              {/if}
            {/each}
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<InviteModal open={creating} roles={roles.state.data?.items ?? []} oncreated={(i, token) => reveal(i, token, 'Convite criado')} onclose={() => (creating = false)} />
<LinkModal
  open={!!shown}
  title={shown?.title ?? ''}
  link={shown?.link ?? ''}
  copyLabel="Copiar convite"
  detail={shown ? until(shown.invite) : ''}
  note='Se perder, use "Gerar de novo" na lista.'
  onclose={() => (shown = null)}
/>
<Modal open={!!revoking} title={`Revogar o convite de ${revoking?.email ?? ''}?`} submitLabel="Revogar convite" danger {busy} {error} errorId="convite-revoga-erro" onsubmit={revoke} onclose={() => (revoking = null)}>
  <p>O link deixa de valer na hora. Para a pessoa entrar, será preciso gerar outro convite.</p>
</Modal>

<style>
  .wrap {
    container-type: inline-size;
    padding-bottom: 48px;
  }
  h1:focus-visible {
    outline: none;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .lede {
    max-width: 66ch;
    margin: 8px 0 12px;
    color: var(--muted);
  }
  .notice {
    min-height: 1.5em;
    margin-bottom: 12px;
    color: var(--ok);
  }
  .alert {
    margin-bottom: 12px;
    color: var(--bad);
  }
  .loading {
    display: grid;
    gap: 6px;
  }
  .cols {
    display: none;
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line);
  }
  .rows li {
    display: grid;
    gap: 2px;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
    font-size: var(--text-sm);
  }
  .mail {
    min-width: 0;
    font-size: var(--text-ui);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .cell {
    color: var(--muted);
  }
  .cell .k {
    margin-right: 0.3em;
  }
  .state {
    font-weight: 600;
    color: var(--muted);
  }
  .state.pending {
    color: var(--warn);
  }
  .state.used {
    color: var(--ok);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 4px;
    margin: 6px 0 0 -12px;
  }
  .acts:empty {
    display: none;
  }

  /* a tabela só cabe com ~940 px de coluna de conteúdo (a lateral já tomou 232 px do desktop) */
  @container (min-width: 940px) {
    .cols,
    .rows li {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 90px 130px 135px 80px 200px;
      align-items: center;
      gap: 0 12px;
      padding-inline: 8px;
    }
    .cols {
      padding-block: 6px;
      color: var(--muted);
      font-size: var(--text-xs);
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .cell .k {
      display: none;
    }
    .acts {
      justify-content: flex-end;
      margin: 0;
    }
    .acts:empty {
      display: block;
    }
    .acts :global(.btn) {
      min-height: 36px;
      padding-inline: 10px;
      font-size: var(--text-sm);
    }
  }
</style>
