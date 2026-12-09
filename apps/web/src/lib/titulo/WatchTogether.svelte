<script lang="ts">
  import { RoomPassword } from '@friend-cine/shared';
  import { playAfterShare, shareOnArrival } from '../sala/arrival';
  import { saveOwnerKey, savePassword } from '../sala/owner';
  import { goto } from '$app/navigation';
  import { tick } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import { account } from '../auth/actor';
  import Button from '../ui/Button.svelte';

  // Diálogo "Assistir junto": nome da sala e criação; ao fechar, o foco volta a quem abriu.
  // startAt (segundos, vindo do chamador; fica só no corpo do pedido): a sala nasce pausada ali e volta a tocar ao fechar a janela de compartilhar.
  type Props = { target: { playableId: number; label: string; opener: HTMLElement | null } | null; onclose: () => void; startAt?: number; heading?: string };
  let { target, onclose, startAt, heading = 'Assistir junto' }: Props = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let name = $state('');
  let error = $state('');
  let password = $state('');
  let passError = $state('');
  let busy = $state(false);

  $effect(() => {
    if (!dialog) return;
    if (target && !dialog.open) {
      name = `Sala de ${$account?.displayName ?? ''}`.trim().slice(0, 60);
      error = '';
      password = '';
      passError = '';
      busy = false;
      dialog.showModal();
    } else if (!target && dialog.open) dialog.close();
  });
  let opener: HTMLElement | null = null;
  $effect(() => {
    if (target) opener = target.opener;
  });
  let run = 0; // Cancelar durante a criação invalida a tentativa: a resposta não navega
  async function close() {
    run++;
    onclose();
    await tick();
    opener?.focus();
  }
  $effect(() => {
    dialog?.addEventListener('nav:close', close);
    return () => dialog?.removeEventListener('nav:close', close);
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!target || busy) return;
    const trimmed = name.trim();
    if (!trimmed) return void (error = 'Dê um nome à sala.');
    if (password && !RoomPassword.safeParse(password).success) return void (passError = 'A senha tem 6 números.');
    passError = '';
    busy = true;
    error = '';
    const mine = ++run;
    let id: string;
    try {
      const created = await apiCall('createRoom', { body: { playableId: target.playableId, name: trimmed, ...(password && { password }), ...(startAt !== undefined && { startAt }) } });
      id = created.id;
      saveOwnerKey(id, created.ownerKey); // quem cria é o dono: a chave fica neste navegador
      if (password) savePassword(id, password, 'browser'); // para a janela de compartilhar mandar o link com a senha
    } catch (err) {
      error = err instanceof ApiClientError ? err.message : 'Não foi possível criar a sala.';
      busy = false;
      return;
    }
    if (mine !== run) return; // a sala foi criada e fica na lista de Salas
    shareOnArrival(id);
    if (startAt !== undefined) playAfterShare(id);
    await goto(`/sala/${encodeURIComponent(id)}`).catch(() => {
      error = 'A sala foi criada, mas não foi possível abri-la. Ela está na lista de Salas.';
      busy = false;
    });
  }
</script>

<dialog bind:this={dialog} aria-labelledby="wt-title" data-nav-layer oncancel={(e) => (e.preventDefault(), close())}>
  <form onsubmit={submit} novalidate>
    <h2 id="wt-title">{heading}</h2>
    {#if target}<p class="what">{target.label}</p>{/if}
    <label for="wt-name">Nome da sala</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input id="wt-name" bind:value={name} maxlength="60" autocomplete="off" autofocus aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'wt-error' : undefined} />
    {#if error}<p id="wt-error" class="error" role="alert">{error}</p>{/if}
    <label for="wt-pass">Senha (opcional)</label>
    <input id="wt-pass" bind:value={password} inputmode="numeric" maxlength="6" autocomplete="off" aria-invalid={passError ? 'true' : undefined} aria-describedby={passError ? 'wt-pass-hint wt-pass-error' : 'wt-pass-hint'} />
    <p id="wt-pass-hint" class="hint">6 números. Vazia, a sala fica aberta.</p>
    {#if passError}<p id="wt-pass-error" class="error" role="alert">{passError}</p>{/if}
    <div class="actions">
      <Button type="button" variant="ghost" onclick={close}>Cancelar</Button>
      <Button type="submit" variant="primary" icon="play" loading={busy}>Criar sala</Button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(440px, calc(100vw - 32px));
    padding: 28px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-modal);
  }
  dialog::backdrop {
    background: rgb(5 8 14 / 0.72);
    backdrop-filter: blur(6px);
  }
  form {
    display: grid;
    gap: 8px;
  }
  h2 {
    font-size: var(--text-2xl);
    font-weight: 800;
  }
  .what {
    margin-bottom: 12px;
    color: var(--muted);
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
  label:not(:first-of-type) {
    margin-top: 8px;
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .error {
    color: var(--bad);
    font-size: var(--text-sm);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
</style>
