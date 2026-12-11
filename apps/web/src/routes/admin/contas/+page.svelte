<script lang="ts">
  import { accountLabel, type Account } from '@friend-cine/shared';
  import { apiCall } from '../../../lib/api';
  import AccountModal from '../../../lib/admin/AccountModal.svelte';
  import { dateTime } from '../../../lib/admin/display';
  import { resetLink } from '../../../lib/admin/invites';
  import LinkModal from '../../../lib/admin/LinkModal.svelte';
  import { createLoad } from '../../../lib/admin/load.svelte';
  import Modal from '../../../lib/admin/Modal.svelte';
  import PasswordModal from '../../../lib/admin/PasswordModal.svelte';
  import { account as me } from '../../../lib/auth/actor';
  import { messageOf } from '../../../lib/auth/session';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import { formatRelative } from '../../../lib/ui/format';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';
  import TextBadge from '../../../lib/ui/TextBadge.svelte';

  const accounts = createLoad(() => apiCall('listAccounts', {}));
  const roles = createLoad(() => apiCall('listRoles', {}));
  const items = $derived(accounts.state.data?.items ?? []);
  const loadError = $derived(accounts.state.error || roles.state.error);
  const loading = $derived(accounts.state.loading || roles.state.loading);
  const reload = () => Promise.all([accounts.reload(), roles.reload()]);

  type Dialog = { kind: 'create' } | { kind: 'edit' | 'password' | 'toggle' | 'sessions'; account: Account };
  let dialog = $state<Dialog | null>(null);
  let notice = $state('');
  let busy = $state(false);
  let error = $state('');
  const target = $derived(dialog && 'account' in dialog ? dialog.account : null);
  const isMe = (a: Account) => a.id === $me?.id;
  const label = (a: Account) => `${a.displayName} (${accountLabel(a)})`;

  // o link de redefinição só existe aqui, enquanto a janela está aberta
  let shown = $state<{ account: Account; link: string; expiresAt: string } | null>(null);
  let linkError = $state('');
  async function makeResetLink(a: Account) {
    error = notice = linkError = '';
    try {
      const { token, expiresAt } = await apiCall('createResetLink', { params: { id: a.id } });
      shown = { account: a, link: resetLink(token), expiresAt };
    } catch (e) {
      linkError = messageOf(e);
    }
  }

  const close = () => (dialog = null);
  async function saved(text: string) {
    close();
    await reload();
    notice = text; // o aviso vem com a lista já atualizada
  }

  // ligar, desligar e encerrar sessões: confirmação com o erro da API dentro do diálogo
  async function runConfirm() {
    if (!dialog || !('account' in dialog)) return;
    const { kind, account: a } = dialog;
    busy = true;
    error = '';
    try {
      if (kind === 'toggle') {
        await apiCall('updateAccount', { params: { id: a.id }, body: { disabled: !a.disabledAt } });
        await saved(`Conta ${accountLabel(a)} ${a.disabledAt ? 'ligada' : 'desligada'}.`);
      } else if (kind === 'sessions') {
        const { count } = await apiCall('endAccountSessions', { params: { id: a.id } });
        await saved(count === 0 ? `A conta ${accountLabel(a)} não tinha sessões abertas.` : `${count} ${count === 1 ? 'sessão encerrada' : 'sessões encerradas'} da conta ${accountLabel(a)}.`);
      }
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
  const ask = (kind: 'edit' | 'password' | 'toggle' | 'sessions', account: Account) => {
    error = '';
    notice = '';
    dialog = { kind, account };
  };
</script>

<svelte:head><title>Contas | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <header class="head">
    <h1>Contas</h1>
    <Button variant="primary" icon="user" onclick={() => ((error = notice = ''), (dialog = { kind: 'create' }))} disabled={loading || !!loadError}>Nova conta</Button>
  </header>
  <p class="lede">Quem entra na administração. Conta criada, ou com a senha reposta, precisa trocar a senha no primeiro acesso. Para trocar a sua, use <a href="/login/senha">Trocar senha</a>.</p>
  <p class="notice" role="status">{notice}</p>
  {#if linkError}<p class="alert" role="alert">{linkError}</p>{/if}

  {#if loading}
    <div class="loading" aria-busy="true" aria-label="Carregando as contas">
      {#each [0, 1, 2, 3] as i (i)}<Skeleton height="56px" />{/each}
    </div>
  {:else if loadError && !accounts.state.data}
    <ErrorState message={loadError} onretry={reload} />
  {:else if items.length === 0}
    <EmptyState illustration="ListaVazia" icon="user" title="Nenhuma conta ainda." text="Crie a primeira em Nova conta." />
  {:else}
    {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
    <div class="cols" aria-hidden="true"><span>Conta</span><span>Cargo</span><span>Estado</span><span>Último acesso</span><span></span></div>
    <ul class="rows">
      {#each items as a (a.id)}
        <li class:off={!!a.disabledAt}>
          <div class="who">
            <strong>{a.displayName}</strong>
            {#if a.username}<span class="user">{a.username}</span>{/if}
            {#if a.email}<span class="user">{a.email}</span>{/if}
            {#if isMe(a)}<TextBadge>você</TextBadge>{/if}
          </div>
          <p class="cell"><span class="k">Cargo: </span>{a.role.name}</p>
          <p class="cell">
            <span class="k">Estado: </span><span class:ok={!a.disabledAt} class="state">{a.disabledAt ? 'Desligada' : 'Ligada'}</span>
            {#if a.mustChangePassword}<span class="pending">Troca de senha pendente</span>{/if}
          </p>
          <p class="cell"><span class="k">Último acesso: </span>{#if a.lastLoginAt}<time datetime={a.lastLoginAt} title={dateTime(a.lastLoginAt)}>{formatRelative(a.lastLoginAt)}</time>{:else}Nunca entrou{/if}</p>
          <div class="acts">
            <Button variant="ghost" aria-label={`Editar a conta ${accountLabel(a)}`} onclick={() => ask('edit', a)}>Editar</Button>
            {#if !isMe(a)}
              <Button variant="ghost" aria-label={`Repor a senha da conta ${accountLabel(a)}`} onclick={() => ask('password', a)}>Repor senha</Button>
              {#if !a.disabledAt}
                <Button variant="ghost" aria-label={`Gerar link de redefinição da conta ${accountLabel(a)}`} onclick={() => makeResetLink(a)}>Gerar link de redefinição</Button>
              {/if}
            {/if}
            <Button variant="ghost" aria-label={isMe(a) ? 'Encerrar as suas outras sessões' : `Encerrar as sessões da conta ${accountLabel(a)}`} onclick={() => ask('sessions', a)}>{isMe(a) ? 'Encerrar outras sessões' : 'Encerrar sessões'}</Button>
            {#if !isMe(a)}
              <Button variant="ghost" aria-label={`${a.disabledAt ? 'Ligar' : 'Desligar'} a conta ${accountLabel(a)}`} onclick={() => ask('toggle', a)}>{a.disabledAt ? 'Ligar' : 'Desligar'}</Button>
            {/if}
          </div>
          {#if isMe(a)}<p class="self">É a conta em que você entrou: ela não se desliga aqui, e a senha se troca em <a href="/login/senha">Trocar senha</a>.</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<AccountModal open={dialog?.kind === 'create' || dialog?.kind === 'edit'} account={dialog?.kind === 'edit' ? dialog.account : null} roles={roles.state.data?.items ?? []} onclose={close} onsaved={(a, created) => saved(created ? `Conta ${accountLabel(a)} criada. Ela troca a senha no primeiro acesso.` : `Conta ${accountLabel(a)} salva.`)} />
<PasswordModal open={dialog?.kind === 'password'} account={dialog?.kind === 'password' ? dialog.account : null} onclose={close} onsaved={(a) => saved(`Senha da conta ${accountLabel(a)} reposta. Ela troca a senha no próximo acesso.`)} />
<LinkModal
  open={!!shown}
  title={`Link de redefinição de ${shown ? accountLabel(shown.account) : ''}`}
  link={shown?.link ?? ''}
  copyLabel="Copiar link"
  detail={shown ? `Quem abrir o link define uma senha nova para a conta ${accountLabel(shown.account)}. Vale até ${dateTime(shown.expiresAt)}, uma vez só.` : ''}
  note="Se perder, gere outro link."
  onclose={() => (shown = null)}
/>
<Modal
  open={dialog?.kind === 'toggle' || dialog?.kind === 'sessions'}
  title={dialog?.kind === 'sessions' ? (target && isMe(target) ? 'Encerrar as suas outras sessões?' : `Encerrar as sessões de ${target ? label(target) : ''}?`) : target?.disabledAt ? `Ligar a conta de ${target ? label(target) : ''}?` : `Desligar a conta de ${target ? label(target) : ''}?`}
  submitLabel={dialog?.kind === 'sessions' ? 'Encerrar sessões' : target?.disabledAt ? 'Ligar conta' : 'Desligar conta'}
  danger={dialog?.kind === 'sessions' || !target?.disabledAt}
  {busy}
  {error}
  errorId="conta-confirma-erro"
  onsubmit={runConfirm}
  onclose={close}
>
  {#if dialog?.kind === 'sessions'}
    <p>{target && isMe(target) ? 'As outras sessões da sua conta saem. A que você está usando continua.' : 'Quem estiver usando a conta sai agora e precisa entrar de novo.'}</p>
  {:else if target?.disabledAt}
    <p>A conta volta a poder entrar, com a senha que já tinha.</p>
  {:else}
    <p>A conta sai de todas as sessões abertas e não entra de novo até ser ligada outra vez. O histórico dela fica.</p>
  {/if}
</Modal>

<style>
  .wrap {
    container-type: inline-size;
    padding-bottom: 48px;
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
  .rows li.off .who strong {
    color: var(--muted);
  }
  .who {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    min-width: 0;
    font-size: var(--text-ui);
    overflow-wrap: anywhere;
  }
  .user {
    color: var(--muted);
    font-size: var(--text-sm);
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
  .state.ok {
    color: var(--ok);
  }
  .pending {
    display: inline-block;
    margin-left: 6px;
    padding: 1px 8px;
    border: 1px solid color-mix(in srgb, var(--warn) 55%, transparent);
    border-radius: var(--radius-pill);
    color: var(--warn);
    font-size: var(--text-xs);
    font-weight: 600;
    white-space: nowrap;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 4px;
    margin: 6px 0 0 -12px;
  }
  .self {
    margin-top: 4px;
    color: var(--muted);
  }

  /* a tabela só cabe com ~940 px de coluna de conteúdo (a lateral já tomou 232 px do desktop) */
  @container (min-width: 940px) {
    .cols,
    .rows li {
      display: grid;
      grid-template-columns: minmax(140px, 1fr) 90px 200px 110px 380px;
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
    .acts :global(.btn) {
      min-height: 36px;
      padding-inline: 10px;
      font-size: var(--text-sm);
    }
    .self {
      grid-column: 1 / -1;
      margin: 0;
    }
  }
</style>
