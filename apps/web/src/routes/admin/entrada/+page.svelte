<script lang="ts">
  import { TORRENT_FILE_MAX_BYTES } from '@friend-cine/shared';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import { startUpload } from '../../../lib/editor/upload';
  import Confirm from '../../../lib/editor/Confirm.svelte';
  import DropZone from '../../../lib/entrada/DropZone.svelte';
  import IncomingList from '../../../lib/entrada/IncomingList.svelte';
  import { buildCatalog, matchExisting, mergeRows, smoothSpeed, tallyText, toClassify, toRow, validateRow, type CatalogState, type ExistingTitle, type IncomingFile, type Row, type UploadItem } from '../../../lib/entrada/incoming-view';
  import LooseSubtitles from '../../../lib/entrada/LooseSubtitles.svelte';
  import UploadList from '../../../lib/entrada/UploadList.svelte';
  import { jobsSocket } from '../../../lib/socket-jobs';
  import TorrentList from '../../../lib/torrent/TorrentList.svelte';
  import { isTorrentFile, magnetNotice, type Disk } from '../../../lib/torrent/torrent-view';
  import { createTorrentsStore, loadTorrents } from '../../../lib/torrent/torrents-store';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import InlineError from '../../../lib/ui/InlineError.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  let rows = $state<Row[]>([]);
  // só para escolher e dar nome aos ids; se falhar, as linhas seguem classificáveis, sem categorias e gêneros
  let catalog = $state<CatalogState>('carregando');
  const readyCatalog = $derived(typeof catalog === 'object' ? catalog : null);
  let loading = $state(true);
  let loadError = $state('');
  let working = $state(false);
  let asking = $state(false);
  let notice = $state('');
  let uploads = $state<UploadItem[]>([]);
  // arquivo e função de cancelar não são estado de tela
  const handles = new SvelteMap<number, { file: File; stop?: { cancel: () => void; discard: () => void } }>();
  let seq = 0;

  // torrents: lista ao vivo, disco do servidor (para o "Baixar") e o aviso de quem solta um .torrent
  const torrentStore = createTorrentsStore({ socket: jobsSocket(), load: loadTorrents });
  const { torrents, available: torrentAvailable, error: torrentError } = torrentStore;
  onDestroy(torrentStore.destroy);
  let disk = $state<Disk | null>(null);
  let torrentNotice = $state('');
  const loadDisk = () =>
    apiCall('getDisk', {}).then(
      (d) => (disk = d),
      () => (disk = null), // sem a leitura, o "Baixar" não bloqueia: o servidor ainda confere
    );

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');

  /** A linha de um item, já casada com o título do acervo (pelo TMDB, depois pelo nome); a busca que falha deixa a linha como está. */
  async function buildRow(f: IncomingFile, titleOf: (id: number) => Promise<ExistingTitle>): Promise<Row> {
    const r = toRow(f);
    // o TMDB vem antes do nome, e vale mesmo com o título da sugestão vazio
    if (r.existing) {
      try {
        const found = matchExisting(r, [await titleOf(r.existing.titleId)]);
        if (found.mode === 'existing') return found;
      } catch {
        // sem o título, a busca por nome abaixo decide
      }
    }
    if (!r.title.trim()) return r;
    try {
      const { items } = await apiCall('listTitles', { query: { q: r.title, pageSize: 8 } });
      return matchExisting(r, items);
    } catch {
      return r; // segue como título novo
    }
  }
  const fetchTitle = (id: number) => apiCall('getTitle', { params: { id } });
  /** O id do IMDb aplicado num card: a linha é refeita do item novo, como na carga. */
  async function identified(item: IncomingFile) {
    const fresh = await buildRow(item, fetchTitle);
    rows = rows.map((r) => (r.id === item.id ? { ...fresh, selected: r.selected } : r));
  }

  async function load() {
    try {
      const page = await apiCall('listIncoming', { query: { pageSize: 200 } });
      // só as linhas novas procuram título igual
      const known = new Set(rows.map((r) => r.id));
      // `existing` não traz categorias e gêneros: um getTitle por título distinto (arquivos da mesma série dividem a chamada)
      const byId = new SvelteMap<number, Promise<ExistingTitle>>();
      const titleOf = (id: number) => byId.get(id) ?? byId.set(id, fetchTitle(id)).get(id)!;
      const matched = await Promise.all(page.items.filter((f) => !known.has(f.id)).map((f) => buildRow(f, titleOf)));
      // `rows` é lido depois da espera: o que o dono editou enquanto os títulos eram buscados não se perde
      rows = mergeRows(rows, page.items, new Map(matched.map((r) => [r.id, r])));
      loadError = '';
    } catch (e) {
      loadError = message(e);
    } finally {
      loading = false;
    }
  }
  async function loadCatalog() {
    catalog = 'carregando';
    try {
      const [c, g] = await Promise.all([apiCall('listCategories', {}), apiCall('listGenres', { query: {} })]);
      catalog = buildCatalog(c.items, g.items);
    } catch {
      catalog = 'falhou';
    }
  }
  onMount(() => {
    void loadCatalog();
    void load();
    void loadDisk();
    return () => handles.forEach((h) => h.stop?.cancel()); // o tus retoma depois; sair da tela só interrompe
  });

  // --- torrents ---
  const readBase64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  async function addTorrentFiles(files: File[]) {
    torrentNotice = '';
    if (!$torrentAvailable) return void (torrentNotice = 'O torrent não está disponível neste servidor');
    for (const file of files) {
      if (file.size > TORRENT_FILE_MAX_BYTES) torrentNotice = 'O arquivo .torrent passa de 10 MB';
      else if (file.size === 0) torrentNotice = `${file.name} está vazio`;
      else {
        try {
          await apiCall('addTorrentFile', { body: { filename: file.name, content: await readBase64(file) } });
          notice = `${file.name} adicionado aos torrents.`;
        } catch (e) {
          torrentNotice = `${file.name}: ${message(e)}`;
        }
      }
    }
    await torrentStore.reload();
  }
  async function addMagnet(magnet: string): Promise<string | null> {
    try {
      const known = $torrents.map((t) => t.id);
      const added = await apiCall('addTorrentMagnet', { body: { magnet } });
      await torrentStore.reload();
      notice = magnetNotice(added.id, known);
      return null;
    } catch (e) {
      return message(e);
    }
  }
  // o disco é lido de novo quando um torrent passa a esperar a escolha dos arquivos
  const choosingKey = $derived($torrents.filter((t) => t.state === 'choosing').map((t) => t.id).join());
  $effect(() => {
    if (choosingKey) void loadDisk();
  });
  // os vídeos do torrent entram na lista de pendentes quando ele conclui
  let lastState: Record<number, string> = {};
  $effect(() => {
    const next: Record<number, string> = {};
    let finished = false;
    for (const t of $torrents) {
      next[t.id] = t.state;
      if (t.state === 'done' && lastState[t.id] && lastState[t.id] !== 'done') finished = true;
    }
    lastState = next;
    if (finished) void untrack(load);
  });

  // --- envios ---
  function begin(id: number) {
    const h = handles.get(id);
    const item = uploads.find((u) => u.id === id);
    if (!h || !item) return;
    let lastT = performance.now();
    let lastSent = item.sent;
    const fail = (text: string) => Object.assign(item, { phase: 'error', message: text, speed: 0 });
    Object.assign(item, { phase: 'sending', message: '', speed: 0 });
    try {
      h.stop = startUpload(h.file, { filename: h.file.name }, {
        onProgress: (sent, total) => {
          const now = performance.now();
          item.size = total;
          if (now - lastT >= 500) {
            item.speed = smoothSpeed(item.speed, sent - lastSent, now - lastT);
            [lastT, lastSent] = [now, sent];
          }
          item.sent = sent;
        },
        onSuccess: () => {
          Object.assign(item, { phase: 'done', sent: item.size, speed: 0 });
          handles.delete(id);
          void load();
        },
        onError: fail,
      });
    } catch {
      fail('Não foi possível iniciar o envio deste arquivo.');
    }
  }
  function add(all: File[]) {
    const torrentFiles = all.filter(isTorrentFile);
    if (torrentFiles.length) void addTorrentFiles(torrentFiles);
    const files = all.filter((f) => !isTorrentFile(f));
    if (!files.length) return;
    for (const file of files) {
      const id = ++seq;
      handles.set(id, { file });
      uploads.push({ id, name: file.name, size: file.size, sent: 0, speed: 0, phase: 'sending', message: '' });
      begin(id);
    }
    notice = `${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'} na lista de envios.`;
  }
  const pause = (id: number) => {
    handles.get(id)?.stop?.cancel(); // o parcial fica para o "Retomar"
    const u = uploads.find((x) => x.id === id);
    if (u) Object.assign(u, { phase: 'paused', speed: 0 });
  };
  const drop = (id: number) => {
    handles.get(id)?.stop?.discard(); // tirar da lista descarta o parcial no servidor
    handles.delete(id);
    uploads = uploads.filter((u) => u.id !== id);
  };
  async function cancelUpload(id: number) {
    const name = uploads.find((u) => u.id === id)?.name;
    drop(id);
    notice = `Envio de ${name} cancelado.`;
    await settleFocus();
  }
  async function dismiss(id: number) {
    drop(id);
    await settleFocus();
  }

  // o foco só é movido se se perdeu para o body (o botão que o tinha sumiu)
  async function settleFocus() {
    await tick();
    if (document.activeElement === document.body) document.getElementById('conteudo')?.focus({ preventScroll: true });
  }
  // o "Tentar de novo" some com o alerta logo no clique: ao fim da carga o foco vai ao título da seção
  async function retryTo(run: () => Promise<void>, heading: string) {
    await run();
    await tick();
    if (document.activeElement === document.body) document.getElementById(heading)?.focus();
  }
  const retry = (run: () => Promise<void>) => retryTo(run, 'pendentes');

  // --- classificação em lote e descarte ---
  async function confirmRows(chosen: Row[]) {
    working = true;
    let done = 0;
    for (const r of chosen) {
      const problem = validateRow(r);
      if (problem) {
        Object.assign(r, { status: 'error', message: problem });
        continue;
      }
      Object.assign(r, { status: 'busy', message: '' });
      try {
        await apiCall('classifyIncoming', { params: { id: r.id }, body: toClassify(r, readyCatalog) });
        rows = rows.filter((x) => x.id !== r.id);
        done++;
      } catch (e) {
        Object.assign(r, { status: 'error', message: message(e) });
      }
    }
    const failed = chosen.length - done;
    notice = `${done} ${done === 1 ? 'arquivo classificado' : 'arquivos classificados'}${failed ? `, ${failed} com erro` : ''}.${readyCatalog || !done ? '' : ' Sem categorias e gêneros: o catálogo deles não carregou.'}`;
    working = false;
    await settleFocus();
  }
  async function discardSelected() {
    asking = false;
    working = true;
    const chosen = rows.filter((r) => r.selected);
    let done = 0;
    for (const r of chosen) {
      Object.assign(r, { status: 'busy', message: '' });
      try {
        await apiCall('discardIncoming', { params: { id: r.id } });
        rows = rows.filter((x) => x.id !== r.id);
        done++;
      } catch (e) {
        Object.assign(r, { status: 'error', message: message(e) });
      }
    }
    const failed = chosen.length - done;
    notice = `${done} ${done === 1 ? 'arquivo descartado' : 'arquivos descartados'}${failed ? `, ${failed} com erro` : ''}.`;
    working = false;
    await settleFocus();
  }
  const confirmSelected = () => confirmRows(rows.filter((r) => r.selected));
  const confirmOne = (id: number) => confirmRows(rows.filter((r) => r.id === id));
  const selectedCount = $derived(rows.filter((r) => r.selected).length);

  const tally = $derived(tallyText(rows));
  const arriving = $derived($torrents.length > 0 || uploads.length > 0 || !!$torrentError);
  // nada esperando nem chegando: a lista vira o convite, com a área de soltar grande
  const inviting = $derived(!loading && !loadError && rows.length === 0 && !arriving);
</script>

<svelte:head><title>Entrada | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <header class="head">
    <div class="title">
      <h1>Entrada</h1>
      <p class="lede">{tally || 'Envie vídeos e diga o que cada um é. Eles entram no catálogo depois de classificados.'}</p>
    </div>
    {#if !inviting}
      <div class="intake"><DropZone onfiles={add} torrent={$torrentAvailable} onmagnet={addMagnet} /></div>
    {/if}
  </header>
  {#if torrentNotice}<p class="alert notice" role="alert">{torrentNotice}</p>{/if}

  {#if arriving}
    <section class="block arriving" aria-labelledby="chegando">
      <h2 id="chegando" tabindex="-1">Chegando</h2>
      {#if $torrents.length}
        {#if $torrentError}<p class="alert" role="alert">{$torrentError} A lista de torrents pode estar desatualizada.</p>{/if}
        <TorrentList torrents={$torrents} {disk} onchange={torrentStore.reload} onnotice={(text) => (notice = text)} />
      {:else if $torrentError}
        <!-- sem a lista, quem tem um download em andamento precisa saber que ela não veio, e não achar que está vazia -->
        <InlineError title="Não foi possível carregar os torrents." detail={$torrentError} onretry={() => retryTo(torrentStore.reload, 'chegando')} />
      {/if}
      {#if uploads.length}
        <div class="uploads"><UploadList items={uploads} onpause={pause} onresume={begin} oncancel={cancelUpload} ondismiss={dismiss} /></div>
      {/if}
    </section>
  {/if}

  <section class="block pending" aria-labelledby="pendentes">
    <h2 id="pendentes" tabindex="-1" class:visually-hidden={inviting}>Para classificar</h2>
    {#if loading}
      <div class="skeletons" aria-busy="true" aria-label="Carregando a entrada">
        {#each [0, 1, 2, 3] as i (i)}<Skeleton height="76px" />{/each}
      </div>
    {:else if loadError && rows.length === 0}
      <ErrorState message={loadError} onretry={() => retry(load)} />
    {:else if inviting}
      <DropZone variant="full" onfiles={add} torrent={$torrentAvailable} onmagnet={addMagnet} onrefresh={load} />
    {:else if rows.length === 0}
      <p class="quiet">Nada esperando classificação ainda. O que está chegando aparece aqui quando terminar.</p>
    {:else}
      {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
      {#if catalog === 'falhou'}
        <InlineError title="Categorias e gêneros indisponíveis." detail="Os arquivos ainda podem ser classificados, mas sem eles." onretry={() => retry(loadCatalog)} />
      {/if}
      <IncomingList bind:rows {catalog} {working} onconfirm={confirmSelected} onconfirmone={confirmOne} onidentified={identified} ondiscard={() => (asking = true)} />
    {/if}
  </section>

  <LooseSubtitles onnotice={(text) => (notice = text)} />
</div>

<p class="visually-hidden" role="status">{notice}</p>

<Confirm
  open={asking}
  title={selectedCount === 1 ? 'Descartar este arquivo?' : `Descartar ${selectedCount} arquivos?`}
  text="Eles saem da Entrada e deixam de esperar classificação. Esta ação não pode ser desfeita."
  confirmLabel="Descartar"
  danger
  onconfirm={discardSelected}
  oncancel={() => (asking = false)}
/>

<style>
  .wrap {
    padding-bottom: 96px;
  }
  /* a área de soltar, a grade do que chega e a linha da triagem se arranjam pela largura da coluna, não da janela */
  .wrap,
  .pending,
  .arriving {
    container-type: inline-size;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px 40px;
  }
  .title {
    min-width: min(100%, 22rem);
  }
  .lede {
    margin-top: 6px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .intake {
    max-width: 100%;
  }
  @container (min-width: 900px) {
    .intake {
      max-width: 34rem;
    }
    .intake :global(.compact) {
      justify-content: flex-end;
      text-align: right;
    }
  }
  .block {
    margin-top: 40px;
  }
  .block h2 {
    margin-bottom: 14px;
    font-size: var(--text-lg);
    font-weight: 800;
  }
  .uploads:not(:first-child) {
    margin-top: 12px;
  }
  .skeletons {
    display: grid;
    gap: 2px;
  }
  .quiet {
    padding: 20px;
    border: 1px dashed var(--line);
    border-radius: var(--radius-lg);
    color: var(--muted);
  }
  .notice {
    margin: 12px 0 0;
  }
  .alert {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    margin-bottom: 16px;
    color: var(--bad);
  }
  section :global(.inline-error:not(:last-child)) {
    margin-bottom: 16px;
  }
</style>
