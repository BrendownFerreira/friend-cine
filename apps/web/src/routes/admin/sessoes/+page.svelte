<script lang="ts">
  import { accountLabel, type OpenSession } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import { apiCall } from '../../../lib/api';
  import { browserOf, dateTime } from '../../../lib/admin/display';
  import { createLoad } from '../../../lib/admin/load.svelte';
  import Modal from '../../../lib/admin/Modal.svelte';
  import { account } from '../../../lib/auth/actor';
  import { messageOf } from '../../../lib/auth/session';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import { formatRelative } from '../../../lib/ui/format';
  import Button from '../../../lib/ui/Button.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';
  import TextBadge from '../../../lib/ui/TextBadge.svelte';

  const sessions = createLoad(() => apiCall('listSessions', {}));
  const items = $derived(sessions.state.data?.items ?? []);

  let target = $state<OpenSession | null>(null);
  let notice = $state('');
  let busy = $state(false);
  let error = $state('');
  let title: HTMLHeadingElement | undefined = $state();

  const who = (s: OpenSession) => `${s.account.displayName} (${accountLabel(s.account)})`;

  async function end() {
    const s = target;
    if (!s) return;
    busy = true;
    error = '';
    try {
      await apiCall('endSession', { params: { id: s.id } });
      target = null;
      // a própria sessão acabou: sem conta, a moldura do /admin leva ao /login e volta para cá depois
      if (s.current) return void account.set(null);
      await sessions.reload();
      notice = `Sessão de ${accountLabel(s.account)} encerrada.`;
      await tick();
      title?.focus(); // a linha sumiu: o foco vai ao título da página
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Sessões | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <h1 bind:this={title} tabindex="-1">Sessões</h1>
  <p class="lede">As entradas abertas agora, de todas as contas. Encerrar uma tira a pessoa daquele navegador na hora. A sessão em que você está é a marcada com "esta sessão".</p>
  <p class="notice" role="status">{notice}</p>

  {#if sessions.state.loading}
    <div class="loading" aria-busy="true" aria-label="Carregando as sessões">
      {#each [0, 1, 2] as i (i)}<Skeleton height="64px" />{/each}
    </div>
  {:else if sessions.state.error && !sessions.state.data}
    <ErrorState message={sessions.state.error} onretry={sessions.reload} />
  {:else if items.length === 0}
    <EmptyState illustration="ListaVazia" icon="rooms" title="Nenhuma sessão aberta." text="As sessões aparecem aqui quando alguém entra." />
  {:else}
    {#if sessions.state.error}<p class="alert" role="alert">{sessions.state.error} A lista abaixo pode estar desatualizada.</p>{/if}
    <div class="cols" aria-hidden="true"><span>Conta</span><span>Criada</span><span>Vista por último</span><span>Endereço</span><span>Navegador</span><span></span></div>
    <ul class="rows">
      {#each items as s (s.id)}
        <li>
          <div class="who">
            <strong>{s.account.displayName}</strong>
            <span class="user">{accountLabel(s.account)}</span>
            {#if s.current}<TextBadge>esta sessão</TextBadge>{/if}
          </div>
          <p class="cell"><span class="k">Criada: </span><time datetime={s.createdAt} title={dateTime(s.createdAt)}>{formatRelative(s.createdAt)}</time></p>
          <p class="cell"><span class="k">Vista por último: </span><time datetime={s.lastSeenAt} title={dateTime(s.lastSeenAt)}>{formatRelative(s.lastSeenAt)}</time></p>
          <p class="cell"><span class="k">Endereço: </span>{s.ip ?? 'Não informado'}</p>
          <div class="cell ua">
            <details>
              <summary><span class="k">Navegador: </span>{browserOf(s.userAgent)}</summary>
              <p class="raw">{s.userAgent ?? 'Sem user agent.'}</p>
            </details>
          </div>
          <div class="acts">
            <Button variant="ghost" aria-label={`Encerrar a sessão de ${who(s)}, ${browserOf(s.userAgent)}${s.current ? ' (esta sessão)' : ''}`} onclick={() => ((error = notice = ''), (target = s))}>Encerrar</Button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<Modal open={!!target} title={target?.current ? 'Encerrar a sessão em que você está?' : `Encerrar a sessão de ${target ? who(target) : ''}?`} submitLabel="Encerrar sessão" danger {busy} {error} errorId="sessao-erro" onsubmit={end} onclose={() => (target = null)}>
  {#if target?.current}
    <p>Você sai da administração agora e volta à tela de entrada.</p>
  {:else if target}
    <p>{browserOf(target.userAgent)}, endereço {target.ip ?? 'não informado'}. A pessoa sai na hora e precisa entrar de novo.</p>
  {/if}
</Modal>

<style>
  .wrap {
    container-type: inline-size;
    padding-bottom: 48px;
  }
  h1:focus-visible {
    outline: none;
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
    min-width: 0;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .k {
    margin-right: 0.3em;
  }
  summary {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    cursor: pointer;
    text-decoration: underline dotted;
    text-underline-offset: 4px;
  }
  .raw {
    margin-top: 4px;
    padding: 8px 10px;
    border-radius: var(--radius);
    background: var(--surface);
    font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .acts {
    margin: 6px 0 0 -12px;
  }

  @media (max-width: 959px) {
    summary {
      min-height: var(--tap);
    }
  }
  @container (min-width: 780px) {
    .cols,
    .rows li {
      display: grid;
      grid-template-columns: minmax(150px, 1.2fr) minmax(90px, 0.8fr) minmax(110px, 0.8fr) minmax(100px, 0.8fr) minmax(150px, 1.2fr) 88px;
      align-items: start;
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
    .rows li {
      align-items: center;
    }
    .cell .k {
      display: none;
    }
    .acts {
      margin: 0;
    }
    .acts :global(.btn) {
      min-height: 36px;
      padding-inline: 10px;
      font-size: var(--text-sm);
    }
  }
</style>
