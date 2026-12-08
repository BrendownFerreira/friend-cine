<script lang="ts">
  import type { Torrent } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { ApiClientError, apiCall } from '../api';
  import Confirm from '../editor/Confirm.svelte';
  import TorrentCard from './TorrentCard.svelte';
  import type { Disk } from './torrent-view';

  type Props = { torrents: Torrent[]; disk: Disk | null; onchange: () => Promise<void>; onnotice: (text: string) => void };
  let { torrents, disk, onchange, onnotice }: Props = $props();

  // quem espera a escolha dos arquivos é uma decisão pendente: vem primeiro e ocupa a linha inteira
  const ordered = $derived([...torrents].sort((a, b) => Number(b.state === 'choosing') - Number(a.state === 'choosing')));
  const busy = new SvelteSet<number>();
  let errors = $state<Record<number, string>>({});
  let asking = $state<Torrent | null>(null);

  async function run(t: Torrent, job: () => Promise<unknown>, done?: string) {
    const card = () => document.querySelector<HTMLElement>(`[data-torrent="${t.id}"]`);
    // o foco estava no cartão (o botão que some ao trocar de estado): ele volta para o cartão, e não para onde a recuperação global o pôs
    const owned = card()?.contains(document.activeElement) ?? false;
    busy.add(t.id);
    errors[t.id] = '';
    try {
      await job();
      await onchange();
      if (done) onnotice(done);
    } catch (e) {
      errors[t.id] = e instanceof ApiClientError ? e.message : 'Algo deu errado.';
    } finally {
      busy.delete(t.id);
    }
    await tick();
    const c = card();
    if (owned && c && !c.contains(document.activeElement)) c.querySelector<HTMLElement>('button:not([disabled])')?.focus();
    // o cartão pode ter saído da lista (cancelado ou dispensado): o foco só se move se se perdeu para o body
    else if (document.activeElement === document.body) document.getElementById('chegando')?.focus({ preventScroll: true });
  }
  const control = (t: Torrent, action: 'pause' | 'resume' | 'cancel' | 'dismiss', done?: string) => run(t, () => apiCall('controlTorrent', { params: { id: t.id, action } }), done);

  function act(t: Torrent, action: 'pause' | 'resume' | 'cancel' | 'dismiss') {
    // só o que já começou a vir pede confirmação: antes disso não há nada gravado
    if (action === 'cancel' && (t.state === 'queued' || t.state === 'downloading' || t.state === 'paused')) asking = t;
    else void control(t, action, action === 'cancel' ? `Torrent ${t.name} cancelado.` : undefined);
  }
  function confirmCancel() {
    const t = asking;
    asking = null;
    if (t) void control(t, 'cancel', `Torrent ${t.name} cancelado.`);
  }
</script>

<ul class="list" aria-label="Torrents">
  {#each ordered as t (t.id)}
    <li class:wide={t.state === 'choosing'}>
      <TorrentCard
        torrent={t}
        {disk}
        busy={busy.has(t.id)}
        error={errors[t.id] ?? ''}
        onstart={(fileIds, imdbId) => run(t, () => apiCall('startTorrent', { params: { id: t.id }, body: { fileIds, ...(imdbId ? { imdbId } : {}) } }), `Download de ${t.name} iniciado.`)}
        onaction={(action) => act(t, action)}
      />
    </li>
  {/each}
</ul>

<Confirm
  open={asking !== null}
  title={asking ? `Cancelar o download de ${asking.name}?` : ''}
  text="Isso apaga o que já veio deste torrent. Esta ação não pode ser desfeita."
  confirmLabel="Cancelar download"
  cancelLabel="Voltar"
  danger
  onconfirm={confirmCancel}
  oncancel={() => (asking = null)}
/>

<style>
  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .wide {
    grid-column: 1 / -1;
  }
</style>
