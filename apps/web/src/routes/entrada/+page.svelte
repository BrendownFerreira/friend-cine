<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { ApiClientError, apiCall } from '../../lib/api';
  import { startUpload } from '../../lib/editor/upload';
  import Confirm from '../../lib/editor/Confirm.svelte';
  import DropZone from '../../lib/entrada/DropZone.svelte';
  import IncomingList from '../../lib/entrada/IncomingList.svelte';
  import { buildCatalog, matchExisting, mergeRows, smoothSpeed, toClassify, toRow, validateRow, type CatalogState, type ExistingTitle, type Row, type UploadItem } from '../../lib/entrada/incoming-view';
  import UploadList from '../../lib/entrada/UploadList.svelte';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../lib/ui/Skeleton.svelte';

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

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');

  async function load() {
    try {
      const page = await apiCall('listIncoming', { query: { pageSize: 200 } });
      // só as linhas novas procuram título igual; a busca que falha deixa a linha como está
      const known = new Set(rows.map((r) => r.id));
      // `existing` não traz categorias e gêneros: um getTitle por título distinto (arquivos da mesma série dividem a chamada)
      const byId = new SvelteMap<number, Promise<ExistingTitle>>();
      const titleOf = (id: number) => byId.get(id) ?? byId.set(id, apiCall('getTitle', { params: { id } })).get(id)!;
      const matched = await Promise.all(
        page.items
          .filter((f) => !known.has(f.id))
          .map(async (f) => {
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
          }),
      );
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
    return () => handles.forEach((h) => h.stop?.cancel()); // o tus retoma depois; sair da tela só interrompe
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
  function add(files: File[]) {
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
  async function retry(run: () => Promise<void>) {
    await run();
    await tick();
    if (document.activeElement === document.body) document.getElementById('pendentes')?.focus();
  }

  // --- classificação em lote e descarte ---
  async function confirmSelected() {
    working = true;
    const chosen = rows.filter((r) => r.selected);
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
  const selectedCount = $derived(rows.filter((r) => r.selected).length);
</script>

<svelte:head><title>Entrada | Friend Cine</title></svelte:head>

<div class="page-top page-x wrap">
  <h1>Entrada</h1>
  <p class="lede">Envie os vídeos e diga o que cada um é. Eles entram no catálogo depois de classificados.</p>

  <div class="layout">
    <div class="send">
      <DropZone onfiles={add} />

      {#if uploads.length}
        <section class="block" aria-labelledby="envios">
          <h2 id="envios">Envios</h2>
          <UploadList items={uploads} onpause={pause} onresume={begin} oncancel={cancelUpload} ondismiss={dismiss} />
        </section>
      {/if}
    </div>

    <section class="block pending" aria-labelledby="pendentes">
      <h2 id="pendentes" tabindex="-1">Esperando classificação</h2>
      {#if loading}
        <div class="skeletons" aria-busy="true" aria-label="Carregando a entrada">
          {#each [0, 1, 2] as i (i)}<Skeleton height="120px" />{/each}
        </div>
      {:else if loadError && rows.length === 0}
        <ErrorState message={loadError} onretry={() => retry(load)} />
      {:else if rows.length === 0}
        <EmptyState icon="inbox" title="Nada esperando classificação." text="Arraste arquivos aqui." />
      {:else}
        {#if loadError}<p class="alert" role="alert">{loadError} A lista abaixo pode estar desatualizada.</p>{/if}
        {#if catalog === 'falhou'}
          <p class="alert" role="alert">
            Categorias e gêneros indisponíveis. Os arquivos ainda podem ser classificados, mas sem eles.
            <Button variant="ghost" onclick={() => retry(loadCatalog)}>Tentar de novo</Button>
          </p>
        {/if}
        <IncomingList bind:rows {catalog} {working} onconfirm={confirmSelected} ondiscard={() => (asking = true)} />
      {/if}
    </section>
  </div>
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
  /* a área de soltar e a linha da entrada se arranjam pela largura da coluna, não da janela */
  .send,
  .pending {
    container-type: inline-size;
  }
  /* tela larga: enviar fica à mão numa coluna fixa, e a lista a classificar ganha o resto */
  @media (min-width: 1440px) {
    .layout {
      display: grid;
      grid-template-columns: minmax(320px, 400px) minmax(0, 1fr);
      gap: 40px;
      align-items: start;
    }
    .send {
      position: sticky;
      top: calc(var(--header-h) + 24px);
    }
    .pending {
      margin-top: 0;
    }
  }
  .lede {
    margin: 8px 0 28px;
    color: var(--muted);
  }
  .block {
    margin-top: 40px;
  }
  .block h2 {
    margin-bottom: 16px;
    font-size: var(--text-lg);
    font-weight: 800;
  }
  .skeletons {
    display: grid;
    gap: 12px;
  }
  .alert {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    margin-bottom: 16px;
    color: var(--bad);
  }
</style>
