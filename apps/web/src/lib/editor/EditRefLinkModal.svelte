<script lang="ts">
  import { MAGNET_MAX, type TitleTorrentRefs, type TorrentRef } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import Modal from '../admin/Modal.svelte';
  import { ApiClientError, apiCall } from '../api';
  import Field from '../auth/Field.svelte';

  /** Troca o link guardado de uma referência (rastreadores, nome). O código tem de ser o mesmo; a API recusa outro com 409. */
  type Props = { titleId: number; target: TorrentRef | null; onsaved: (data: TitleTorrentRefs) => void; onclose: () => void };
  let { titleId, target, onsaved, onclose }: Props = $props();

  let magnet = $state('');
  let error = $state('');
  let busy = $state(false);
  let input: HTMLInputElement | undefined = $state();

  $effect(() => {
    const t = target;
    if (!t) return;
    untrack(() => {
      magnet = t.magnet;
      error = '';
      busy = false;
    });
  });

  async function save() {
    const m = magnet.trim();
    if (!m) return void ((error = 'Cole o link magnético do torrent.'), input?.focus());
    busy = true;
    error = '';
    try {
      onsaved(await apiCall('updateTorrentRef', { params: { id: titleId, refId: target!.id }, body: { magnet: m } }));
    } catch (e) {
      error = e instanceof ApiClientError ? e.message : 'Não foi possível salvar o link.';
      if (document.activeElement === document.body) input?.focus({ preventScroll: true });
    } finally {
      busy = false;
    }
  }
</script>

<Modal open={target !== null} title="Editar link" submitLabel="Salvar link" {busy} {error} errorId="editref-erro" onsubmit={save} {onclose}>
  {#if target}<p>Torrent <strong>{target.name}</strong>. Cole o link completo do mesmo torrent, com os rastreadores. Um link de outro torrent é recusado.</p>{/if}
  <Field id="editref-link" label="Link magnético" bind:value={magnet} bind:input autocomplete="off" maxlength={MAGNET_MAX} sharedError={error ? 'editref-erro' : ''} />
</Modal>
