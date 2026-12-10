<script lang="ts">
  import type { TitleTorrentRefs, TorrentRef, TorrentRefLink } from '@friend-cine/shared';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import ErrorState from '../ui/ErrorState.svelte';
  import Skeleton from '../ui/Skeleton.svelte';
  import Confirm from './Confirm.svelte';
  import EditRefLinkModal from './EditRefLinkModal.svelte';
  import LinkRefModal from './LinkRefModal.svelte';
  import RefGroups from './RefGroups.svelte';
  import Section from './Section.svelte';
  import { canManageTorrents, linkCandidate, sourceLabel, toCandidate, withoutLink, type Candidate } from './torrent-refs';

  /**
   * "Origem dos arquivos": de que torrent e de que arquivo dele cada origem do título pode ser obtida de novo. Só para quem gerencia torrents.
   * `reloadKey`: quem muda as origens (o painel do vídeo) soma 1 e a lista é lida de novo, sem trocar a tela por esqueleto.
   */
  type Props = { titleId: number; reloadKey?: number };
  let { titleId, reloadKey = 0 }: Props = $props();

  let data = $state<TitleTorrentRefs | null>(null);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let error = $state('');
  let attempt = $state(0);
  let seq = 0;

  let linkOpen = $state(false);
  let linkSources = $state<Candidate[]>([]);
  let editing = $state<TorrentRef | null>(null);
  let asking = $state<{ ref: TorrentRef; link: TorrentRefLink } | null>(null);
  let copiedId = $state<number | null>(null);
  let notice = $state('');
  let busy = $state(false);

  const message = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.message : fallback);

  $effect(() => {
    if (!$canManageTorrents) return;
    const id = titleId;
    void attempt;
    untrack(() => {
      data = null;
      notice = '';
      void load(id);
    });
  });
  $effect(() => {
    if (!reloadKey || !$canManageTorrents) return;
    untrack(() => void load(titleId, true));
  });
  /** `silent`: relê sem esqueleto e, se falhar com a lista na tela, deixa a lista como está. Devolve se a leitura deu certo. */
  async function load(id: number, silent = false): Promise<boolean> {
    const mine = ++seq;
    if (!silent || !data) status = 'loading';
    try {
      const d = await apiCall('getTitleTorrentRefs', { params: { id } });
      if (mine !== seq) return true;
      data = d;
      status = 'ready';
      return true;
    } catch (e) {
      if (mine !== seq) return true;
      if (!(silent && data)) {
        error = message(e, 'Algo deu errado');
        status = 'error';
      }
      return false;
    }
  }

  // o elemento que tinha o foco pode ter saído da tela (última origem ligada, último arquivo do grupo desligado): o foco vai para o título da seção
  async function rescueFocus() {
    await tick();
    if (document.activeElement && document.activeElement !== document.body) return;
    const h = document.querySelector<HTMLElement>('#origem-torrent h2');
    if (!h) return;
    h.tabIndex = -1;
    h.focus({ preventScroll: true });
  }

  // a resposta de ligar e de editar já é a lista nova
  const take = (d: TitleTorrentRefs) => {
    data = d;
    linkOpen = false;
    editing = null;
    notice = '';
    void rescueFocus();
  };
  const openLink = (sources: Candidate[]) => {
    linkSources = sources;
    linkOpen = true;
  };

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  async function copy(ref: TorrentRef) {
    notice = '';
    try {
      await navigator.clipboard.writeText(ref.magnet);
      copiedId = ref.id;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copiedId = null), 4000);
    } catch {
      // o http da rede local não tem a área de transferência: o campo de "Editar link" mostra o link para copiar à mão
      notice = 'Não foi possível copiar. Abra "Editar link" e copie de lá.';
    }
  }

  async function unlink() {
    const a = asking;
    if (!a) return;
    asking = null;
    busy = true;
    notice = '';
    try {
      await apiCall('unlinkTorrentRef', { params: { id: a.link.sourceId } });
    } catch (e) {
      notice = message(e, 'Não foi possível desligar.');
      busy = false;
      return;
    }
    // desligou: a linha sai já, e a releitura só confere; se ela falhar, o aviso é outro
    if (data) data = withoutLink(data, a.link.sourceId);
    void rescueFocus();
    if (!(await load(titleId, true))) notice = 'Desligado, mas não foi possível atualizar a lista. Ela pode estar desatualizada: recarregue a página.';
    busy = false;
    void rescueFocus();
  }
</script>

{#if $canManageTorrents}
  <Section id="origem-torrent" title="Origem dos arquivos" hint="De que torrent cada arquivo pode ser obtido de novo. “Conferido” quer dizer que o tamanho do arquivo no servidor é igual ao declarado no torrent.">
    {#if status === 'loading'}
      <div aria-busy="true" class="sk"><Skeleton height="120px" /></div>
    {:else if status === 'error'}
      <ErrorState message={error} onretry={() => attempt++} />
    {:else if data}
      <div class="body" aria-busy={busy}>
        <RefGroups
          {data}
          {copiedId}
          oncopy={copy}
          onedit={(r) => (editing = r)}
          onswap={(l) => openLink([linkCandidate(l)])}
          onunlink={(ref, link) => (asking = { ref, link })}
          onlink={() => openLink(data!.unlinked.map(toCandidate))}
        />
        {#if notice}<p class="err" role="alert">{notice}</p>{/if}
      </div>
    {/if}
  </Section>

  <LinkRefModal open={linkOpen} {titleId} sources={linkSources} onlinked={take} onclose={() => (linkOpen = false)} />
  <EditRefLinkModal {titleId} target={editing} onsaved={take} onclose={() => (editing = null)} />
  <Confirm
    open={asking !== null}
    title={asking ? `Desligar ${sourceLabel(asking.link)}?` : ''}
    text={asking ? `A origem deixa de apontar para o arquivo de “${asking.ref.name}”. O link do torrent continua guardado e dá para ligar de novo.` : ''}
    confirmLabel="Desligar"
    danger
    onconfirm={unlink}
    oncancel={() => (asking = null)}
  />
{/if}

<style>
  .body,
  .sk {
    display: grid;
    gap: 12px;
  }
  .err {
    color: var(--bad);
  }
</style>
