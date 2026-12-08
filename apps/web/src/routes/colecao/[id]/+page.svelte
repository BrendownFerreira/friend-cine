<script lang="ts">
  import { CollectionRole, TITLE_NAME_MAX, type CollectionDetail, type CollectionItem, type CollectionKind, type TitleListItem } from '@friend-cine/shared';
  import { goto } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import PosterCard from '../../../lib/catalogo/PosterCard.svelte';
  import TitleRail from '../../../lib/catalogo/TitleRail.svelte';
  import KindPicker from '../../../lib/colecao/KindPicker.svelte';
  import { KIND_LABELS, byRelease, itemKey, moveItem, toItemsInput } from '../../../lib/colecao/items';
  import { ROLE_LABELS } from '../../../lib/editor/classification';
  import Confirm from '../../../lib/editor/Confirm.svelte';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  let { data }: { data: { id: number | null } } = $props();

  let col = $state<CollectionDetail | null>(null);
  let status = $state<'loading' | 'ok' | 'missing' | 'error'>('loading');
  let loadError = $state('');
  // as filhas abertas: dão a prateleira de cada uma e o ano delas na ordem de lançamento
  let children = $state<Record<number, CollectionDetail | null>>({});
  let order = $state<'story' | 'release'>('story');
  let editing = $state(false);
  let busy = $state(false);
  let actionError = $state('');
  let notice = $state('');
  let asking = $state(false);
  // edição
  let name = $state('');
  let saving = $state(false);
  let nameError = $state('');
  let q = $state('');
  let results = $state<CollectionItem[]>([]);
  let searched = $state(false);
  let searching = $state(false);
  let addError = $state('');
  let candidates = $state<TitleListItem[] | null>(null);
  let candidatesError = $state('');
  let pick = $state<number | null>(null);
  let usePoster = $state(true);
  let useBackdrop = $state(true);
  let imgSaving = $state(false);
  let imgError = $state('');

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado.');
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const kinds = { movie: 'Filme', series: 'Série', other: 'Outro' } as const;
  const nameOf = (i: CollectionItem) => (i.type === 'title' ? i.title.name : i.collection.name);
  const posterOf = (i: CollectionItem) => (i.type === 'title' ? i.title.posterUrl : i.collection.posterUrl);
  // imagem que não carrega some e deixa o fundo do quadro (o nome ao lado diz o que é)
  const hide = (e: Event) => ((e.currentTarget as HTMLElement).style.visibility = 'hidden');
  const hrefOf = (i: CollectionItem) => (i.type === 'title' ? `/titulo/${i.title.id}` : `/colecao/${i.collection.id}`);

  const big = $derived(col?.kind === 'universe' || col?.kind === 'studio');
  const story = $derived(col?.kind === 'franchise' || col?.kind === 'saga');
  const childYears = $derived(
    Object.fromEntries(
      Object.entries(children).map(([id, d]) => {
        // shortcut: só os títulos diretos da filha; uma neta sem título direto na filha não conta o ano
        const years = d?.items.flatMap((i) => (i.type === 'title' && i.title.year !== null ? [i.title.year] : [])) ?? [];
        return [id, years.length ? Math.min(...years) : null];
      }),
    ),
  );
  const ordered = $derived(col ? (order === 'release' ? byRelease(col.items, childYears) : col.items) : []);
  const titleItems = $derived(ordered.filter((i) => i.type === 'title'));
  const childItems = $derived(ordered.filter((i) => i.type === 'collection'));
  const present = $derived(new Set(col?.items.map(itemKey) ?? []));
  // a prateleira da filha: os títulos dela e as coleções de dentro dela, na ordem dela
  const shelf = (d: CollectionDetail) =>
    d.items.map((i) => (i.type === 'title' ? i.title : { id: i.collection.id, name: i.collection.name, posterUrl: i.collection.posterUrl, href: `/colecao/${i.collection.id}` }));

  let seq = 0;
  let saves = 0; // releitura de uma gravação antiga não passa por cima da mais nova
  $effect(() => {
    const id = data.id;
    untrack(() => {
      if (col?.id !== id) status = 'loading'; // outra coleção (link de pai ou de filha): sem mostrar a anterior
      editing = false;
      order = 'story';
      results = [];
      searched = false;
      q = '';
      candidates = null;
      pick = null;
      notice = '';
      actionError = '';
      void load(id);
    });
  });

  async function load(id: number | null) {
    const mine = ++seq;
    if (id === null) {
      status = 'missing';
      return;
    }
    try {
      const c = await apiCall('getCollection', { params: { id } });
      if (mine !== seq) return;
      col = c;
      name = c.name;
      status = 'ok';
      void loadChildren(c, mine);
    } catch (e) {
      if (mine !== seq) return;
      status = e instanceof ApiClientError && e.code === 'NOT_FOUND' ? 'missing' : 'error';
      loadError = message(e);
    }
  }
  async function loadChildren(c: CollectionDetail, mine = seq) {
    const ids = c.items.flatMap((i) => (i.type === 'collection' ? [i.collection.id] : []));
    const found = await Promise.all(ids.map((id) => apiCall('getCollection', { params: { id } }).catch(() => null)));
    if (mine === seq) children = Object.fromEntries(ids.map((id, k) => [id, found[k] ?? null]));
  }
  // os títulos da coleção e das descendentes (a API já desce), de onde a imagem pode vir; relidos a cada gravação dos itens
  let candSeq = 0;
  async function loadCandidates() {
    const c = col;
    if (!c) return;
    const mine = ++candSeq;
    candidatesError = '';
    try {
      const { items } = await apiCall('listTitles', { query: { collection: c.id, pageSize: 200 } });
      if (mine !== candSeq || col?.id !== c.id) return;
      candidates = items;
      if (pick !== null && !items.some((t) => t.id === pick)) pick = null; // o título escolhido saiu da coleção
    } catch (e) {
      if (mine === candSeq) candidatesError = message(e);
    }
  }

  async function toggleEdit() {
    editing = !editing;
    if (editing && candidates === null) void loadCandidates();
  }
  async function startAdding() {
    editing = true;
    if (candidates === null) void loadCandidates();
    await tick();
    document.getElementById('busca')?.focus();
  }

  // o controle focado pode ter ficado desabilitado ou sumido (o foco vai ao body): só então o foco é movido
  async function refocus(pick: () => HTMLElement | null | undefined) {
    await tick();
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest('.items')) return;
    pick()?.focus({ preventScroll: true });
  }

  /** Grava os itens na ordem; devolve a mensagem de erro (ex.: o 409 do ciclo) ou null. */
  async function saveItems(items: CollectionItem[], done: string): Promise<string | null> {
    const c = col;
    if (!c || busy) return 'Aguarde a gravação anterior.';
    busy = true;
    actionError = '';
    addError = '';
    try {
      await apiCall('updateCollection', { params: { id: c.id }, body: { items: toItemsInput(items) } });
      c.items = items.map((i, position) => ({ ...i, position }));
      notice = done;
      if (candidates !== null) void loadCandidates();
      const mine = ++saves;
      // a contagem (títulos das filhas incluídos) só o servidor sabe; sem a releitura, fica a lista local
      void apiCall('getCollection', { params: { id: c.id } }).then(
        (fresh) => {
          if (mine !== saves || col?.id !== fresh.id || busy) return;
          c.count = fresh.count;
          c.items = fresh.items;
          if (fresh.items.some((i) => i.type === 'collection' && !(i.collection.id in children))) void loadChildren(fresh);
        },
        () => {},
      );
      return null;
    } catch (err) {
      return message(err);
    } finally {
      busy = false;
    }
  }

  // o foco fica no botão que acabou de mover, que agora está em outra linha
  async function move(index: number, by: -1 | 1) {
    if (!col) return;
    const it = col.items[index];
    if (!it) return;
    const key = itemKey(it);
    const err = await saveItems(moveItem(col.items, index, by), `${nameOf(it)}: posição ${index + by + 1} de ${col.items.length}.`);
    if (err) actionError = err;
    const q = (d: number) => document.querySelector<HTMLElement>(`[data-move="${key}:${d}"]:not(:disabled)`);
    await refocus(() => q(by) ?? q(-by)); // no topo ou no fim, a direção oposta é a reserva
  }

  async function setRole(index: number, role: CollectionRole) {
    if (!col) return;
    const it = col.items[index];
    if (!it) return;
    const err = await saveItems(col.items.map((x, k) => (k === index ? { ...x, role } : x)), `${nameOf(it)}: ${ROLE_LABELS[role]}.`);
    if (err) actionError = err;
    await refocus(() => document.getElementById(`papel-${itemKey(it)}`));
  }

  async function remove(index: number) {
    if (!col) return;
    const it = col.items[index];
    if (!it) return;
    const near = col.items[index + 1] ?? col.items[index - 1];
    const err = await saveItems(col.items.filter((_, k) => k !== index), `${nameOf(it)} saiu da coleção.`);
    if (err) actionError = err;
    await refocus(() => (near ? document.querySelector<HTMLElement>(`[data-remove="${itemKey(near)}"]`) : document.getElementById('busca')));
  }

  async function search() {
    const term = q.trim();
    const c = col;
    if (!term || !c) return;
    searching = true;
    addError = '';
    try {
      const [t, k] = await Promise.all([
        apiCall('listTitles', { query: { q: term, pageSize: 8 } }),
        apiCall('listCollections', { query: { q: term, pageSize: 8 } }),
      ]);
      results = [
        ...k.items.filter((x) => x.id !== c.id).map((collection): CollectionItem => ({ type: 'collection', role: 'main', position: 0, collection })),
        ...t.items.map((title): CollectionItem => ({ type: 'title', role: 'main', position: 0, title })),
      ];
      searched = true;
    } catch (e) {
      addError = message(e);
    } finally {
      searching = false;
    }
  }

  async function add(it: CollectionItem) {
    if (!col) return;
    const err = await saveItems([...col.items, it], `${nameOf(it)} entrou na coleção.`);
    if (err) addError = err;
    await refocus(() => document.getElementById('busca'));
  }

  async function rename(e: SubmitEvent) {
    e.preventDefault();
    const c = col;
    if (!c || saving || !name.trim() || name.trim() === c.name) return;
    saving = true;
    nameError = '';
    try {
      // troca só o nome pt-BR; os outros idiomas ficam
      const r = await apiCall('updateCollection', { params: { id: c.id }, body: { names: { ...c.names, 'pt-BR': name.trim() } } });
      c.names = r.names;
      c.name = r.name;
      name = r.name;
      notice = 'Nome salvo.';
    } catch (err) {
      nameError = message(err);
    } finally {
      saving = false;
    }
    await tick();
    document.getElementById('nome')?.focus({ preventScroll: true }); // o Salvar acabou de se desabilitar
  }

  async function setKind(kind: CollectionKind) {
    const c = col;
    if (!c || busy) return;
    busy = true;
    actionError = '';
    try {
      const r = await apiCall('updateCollection', { params: { id: c.id }, body: { kind } });
      c.kind = r.kind;
      notice = `Tipo: ${KIND_LABELS[r.kind].one}.`;
    } catch (err) {
      actionError = message(err);
    } finally {
      busy = false;
    }
    await tick();
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[aria-labelledby="tipo"] [aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  async function useImage() {
    const c = col;
    if (!c || pick === null || (!usePoster && !useBackdrop) || imgSaving) return;
    imgSaving = true;
    imgError = '';
    try {
      const r = await apiCall('updateCollection', {
        params: { id: c.id },
        body: { ...(usePoster && { posterFromTitleId: pick }), ...(useBackdrop && { backdropFromTitleId: pick }) },
      });
      c.posterUrl = r.posterUrl;
      c.backdropUrl = r.backdropUrl;
      notice = 'Imagem trocada.';
    } catch (err) {
      imgError = message(err);
    } finally {
      imgSaving = false;
    }
    await tick();
    if (document.activeElement === document.body) document.getElementById('usar-imagem')?.focus({ preventScroll: true });
  }

  async function destroy() {
    if (!col) return;
    asking = false;
    busy = true;
    try {
      await apiCall('deleteCollection', { params: { id: col.id } });
      await goto('/colecoes');
    } catch (err) {
      actionError = message(err);
      busy = false;
    }
  }
</script>

<svelte:head><title>{col ? `${col.name} | ` : ''}Coleção | Friend Cine</title></svelte:head>

{#if status === 'loading'}
  <div class="page-top page-x" aria-busy="true" aria-label="Carregando a coleção"><Skeleton height="320px" /></div>
{:else if status === 'missing'}
  <div class="page-top page-x">
    <EmptyState icon="grid" title="Coleção não encontrada." text="Ela pode ter sido apagada.">
      <Button href="/colecoes">Ver as coleções</Button>
    </EmptyState>
  </div>
{:else if status === 'error' || !col}
  <div class="page-top page-x"><ErrorState message={loadError} onretry={() => load(data.id)} /></div>
{:else}
  <section class="top" class:big class:bare={!col.backdropUrl} aria-labelledby="titulo-colecao">
    {#if col.backdropUrl}<img class="backdrop" src={col.backdropUrl} alt="" fetchpriority="high" onerror={hide} />{/if}
    <div class="shade" aria-hidden="true"></div>
    <div class="inner page-x">
      {#if !big}
        <span class="cover">
          {#if col.posterUrl}<img src={col.posterUrl} alt="" onerror={hide} />{:else}<span class="fallback" aria-hidden="true">{col.name}</span>{/if}
        </span>
      {/if}
      <div class="head">
        <nav class="crumbs" aria-label="Onde esta coleção está">
          <a href="/colecoes">Coleções</a>
          {#if col.parents.length}
            <span aria-hidden="true">›</span>
            <span class="parents">
              {#each col.parents as p, i (p.id)}<a href={`/colecao/${p.id}`}>{p.name}</a>{#if i < col.parents.length - 1}<span class="sep">, </span>{/if}{/each}
            </span>
          {/if}
        </nav>
        <h1 id="titulo-colecao">{col.name}</h1>
        <p class="meta">
          <span class="kind">{KIND_LABELS[col.kind].one}</span>
          <span>{plural(col.count, 'título', 'títulos')}</span>
          {#if childItems.length}<span>{plural(childItems.length, 'coleção', 'coleções')}</span>{/if}
        </p>
        <div class="actions">
          <Button icon="gear" aria-pressed={editing} onclick={toggleEdit}>{editing ? 'Concluir edição' : 'Editar coleção'}</Button>
        </div>
      </div>
    </div>
  </section>

  <div class="body page-x">
    {#if actionError && !editing}<p class="alert" role="alert">{actionError}</p>{/if}

    {#if editing}
      <div class="edit">
        <section class="panel" aria-labelledby="ed-nome">
          <h2 id="ed-nome">Nome e tipo</h2>
          <form onsubmit={rename}>
            <label for="nome">Nome</label>
            <div class="row">
              <input id="nome" bind:value={name} maxlength={TITLE_NAME_MAX} autocomplete="off" aria-invalid={nameError ? 'true' : undefined} aria-describedby={nameError ? 'nome-erro' : undefined} />
              <Button type="submit" loading={saving} disabled={!name.trim() || name.trim() === col.name}>Salvar nome</Button>
            </div>
            {#if nameError}<p id="nome-erro" class="alert" role="alert">{nameError}</p>{/if}
          </form>
          <KindPicker id="tipo" label="Tipo" value={col.kind} disabled={busy} onchange={setKind} />
          <p class="hint">O tipo muda o jeito de mostrar: universo e estúdio em prateleiras, franquia e saga em ordem, temática em grade.</p>
        </section>

        <section class="panel" aria-labelledby="ed-itens">
          <h2 id="ed-itens">Itens</h2>
          <p class="hint">Na ordem da história. O papel diz o que cada um é dentro desta coleção.</p>
          {#if actionError}<p class="alert" role="alert">{actionError}</p>{/if}
          {#if col.items.length === 0}
            <p class="none">Nenhum item ainda. Busque abaixo um título ou outra coleção.</p>
          {:else}
            <ol class="items">
              {#each col.items as it, i (itemKey(it))}
                {@const key = itemKey(it)}
                {@const n = nameOf(it)}
                <li class="item">
                  <span class="pos" aria-hidden="true">{i + 1}</span>
                  <span class="thumb" class:stack={it.type === 'collection'}>{#if posterOf(it)}<img src={posterOf(it)} alt="" loading="lazy" onerror={hide} />{/if}</span>
                  <span class="what">
                    <a href={hrefOf(it)}>{n}</a>
                    <span class="sub">
                      {#if it.type === 'title'}{kinds[it.title.kind]}{#if it.title.year}, {it.title.year}{/if}{:else}Coleção, {KIND_LABELS[it.collection.kind].one.toLowerCase()}{/if}
                    </span>
                  </span>
                  <span class="role">
                    <label class="visually-hidden" for="papel-{key}">Papel de {n}</label>
                    <select id="papel-{key}" value={it.role} disabled={busy} onchange={(e) => setRole(i, e.currentTarget.value as CollectionRole)}>
                      {#each CollectionRole.options as r (r)}<option value={r}>{ROLE_LABELS[r]}</option>{/each}
                    </select>
                  </span>
                  <span class="acts">
                    <Button variant="ghost" data-move="{key}:-1" disabled={busy || i === 0} aria-label={`Subir ${n}`} onclick={() => move(i, -1)}>Subir</Button>
                    <Button variant="ghost" data-move="{key}:1" disabled={busy || i === col.items.length - 1} aria-label={`Descer ${n}`} onclick={() => move(i, 1)}>Descer</Button>
                    <Button variant="ghost" data-remove={key} disabled={busy} aria-label={`Tirar ${n} da coleção`} onclick={() => remove(i)}>Tirar</Button>
                  </span>
                </li>
              {/each}
            </ol>
          {/if}

          <div class="add">
            <label for="busca">Adicionar título ou coleção</label>
            <div class="row">
              <input id="busca" type="search" bind:value={q} maxlength="120" autocomplete="off" placeholder="Nome" aria-describedby={addError ? 'busca-erro' : undefined} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), void search())} />
              <Button icon="search" loading={searching} disabled={!q.trim()} onclick={search}>Buscar</Button>
            </div>
            {#if addError}<p id="busca-erro" class="alert" role="alert">{addError}</p>{/if}
            {#if searched && !searching}
              {#if results.length}
                <ul class="results" aria-label="Resultados da busca">
                  {#each results as r (itemKey(r))}
                    {@const inside = present.has(itemKey(r))}
                    <li>
                      <span class="thumb" class:stack={r.type === 'collection'}>{#if posterOf(r)}<img src={posterOf(r)} alt="" loading="lazy" onerror={hide} />{/if}</span>
                      <span class="what">
                        <span class="rname">{nameOf(r)}</span>
                        <span class="sub">{#if r.type === 'title'}{kinds[r.title.kind]}{#if r.title.year}, {r.title.year}{/if}{:else}Coleção, {KIND_LABELS[r.collection.kind].one.toLowerCase()}{/if}</span>
                      </span>
                      {#if inside}
                        <span class="in"><span class="visually-hidden">{nameOf(r)}: </span>Já está aqui</span>
                      {:else}
                        <Button variant="ghost" disabled={busy} aria-label={`Adicionar ${nameOf(r)}`} onclick={() => add(r)}>Adicionar</Button>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="none" role="status">Nada encontrado para “{q.trim()}”.</p>
              {/if}
            {/if}
          </div>
        </section>

        <section class="panel" aria-labelledby="ed-imagem">
          <h2 id="ed-imagem">Imagem</h2>
          <p class="hint">Use o pôster ou o fundo de um título desta coleção ou das coleções de dentro dela.</p>
          {#if candidatesError}
            <p class="alert" role="alert">{candidatesError}</p>
            <Button onclick={loadCandidates}>Tentar de novo</Button>
          {:else if candidates === null}
            <div class="picks" aria-busy="true" aria-label="Carregando os títulos">{#each [0, 1, 2, 3] as k (k)}<span class="pk"><Skeleton height="100%" /></span>{/each}</div>
          {:else if candidates.length === 0}
            <p class="none">Adicione títulos para escolher a imagem de um deles.</p>
          {:else}
            <div class="picks" role="group" aria-label="Título de onde vem a imagem">
              {#each candidates as t (t.id)}
                <button type="button" class="pk" aria-pressed={pick === t.id} onclick={() => (pick = t.id)}>
                  {#if t.posterUrl}<img src={t.posterUrl} alt="" loading="lazy" onerror={hide} />{:else}<span class="fallback">{t.name}</span>{/if}
                  <span class="visually-hidden">{t.name}</span>
                </button>
              {/each}
            </div>
            <fieldset class="use">
              <legend class="visually-hidden">O que usar do título</legend>
              <label><input type="checkbox" bind:checked={usePoster} /> Pôster</label>
              <label><input type="checkbox" bind:checked={useBackdrop} /> Fundo</label>
            </fieldset>
            <div class="row end">
              <Button id="usar-imagem" variant="primary" loading={imgSaving} disabled={pick === null || (!usePoster && !useBackdrop)} aria-describedby="imagem-porque" onclick={useImage}>Trocar imagem</Button>
              <p id="imagem-porque" class="hint">
                {#if pick === null}Escolha um título acima.{:else if !usePoster && !useBackdrop}Marque pôster, fundo ou os dois.{:else}Da imagem de {candidates.find((t) => t.id === pick)?.name}.{/if}
              </p>
            </div>
            {#if imgError}<p class="alert" role="alert">{imgError}</p>{/if}
          {/if}
        </section>

        <section class="panel danger" aria-labelledby="ed-apagar">
          <h2 id="ed-apagar">Apagar</h2>
          <p class="hint">Os títulos e as coleções de dentro continuam no catálogo.</p>
          <div><Button variant="ghost" onclick={() => (asking = true)} disabled={busy}>Apagar coleção</Button></div>
        </section>
      </div>
    {:else if col.items.length === 0}
      <EmptyState icon="grid" title="Nada nesta coleção ainda." text="Ponha títulos ou outras coleções dentro dela, na ordem que quiser.">
        <Button variant="primary" onclick={startAdding}>Adicionar itens</Button>
      </EmptyState>
    {:else if big}
      <div class="shelves">
        {#each childItems as it (itemKey(it))}
          {#if it.type === 'collection'}
            {@const d = children[it.collection.id]}
            {#if d && d.items.length}
              <TitleRail id={`filha-${it.collection.id}`} title={it.collection.name} items={shelf(d)} more={`/colecao/${it.collection.id}`} />
            {:else}
              <section class="lone page-x" aria-labelledby={`filha-${it.collection.id}`}>
                <h2 id={`filha-${it.collection.id}`}><a href={`/colecao/${it.collection.id}`}>{it.collection.name}</a></h2>
                <p class="none">{d === undefined ? 'Carregando…' : 'Nenhum título ainda.'}</p>
              </section>
            {/if}
          {/if}
        {/each}
        {#if titleItems.length}
          <TitleRail id="soltos" title={childItems.length ? 'Outros títulos' : 'Títulos'} items={titleItems.flatMap((i) => (i.type === 'title' ? [i.title] : []))} />
        {/if}
      </div>
    {:else if story}
      {#if titleItems.length}
        <div class="bar">
          <h2 id="na-ordem">{order === 'story' ? 'Na ordem da história' : 'Na ordem de lançamento'}</h2>
          <div class="order" role="group" aria-label="Ordem">
            <button type="button" aria-pressed={order === 'story'} onclick={() => (order = 'story')}>Ordem da história</button>
            <button type="button" aria-pressed={order === 'release'} onclick={() => (order = 'release')}>Ordem de lançamento</button>
          </div>
        </div>
        <ol class="story" aria-labelledby="na-ordem">
          {#each titleItems as it, i (itemKey(it))}
            {#if it.type === 'title'}
              <li>
                <a class="entry" href={`/titulo/${it.title.id}`}>
                  <span class="num" aria-hidden="true">{i + 1}</span>
                  <span class="still">{#if it.title.backdropUrl || it.title.posterUrl}<img src={it.title.backdropUrl ?? it.title.posterUrl} alt="" loading="lazy" onerror={hide} />{/if}</span>
                  <span class="txt">
                    <span class="ename">{it.title.name}</span>
                    <span class="emeta">
                      {#if it.title.year}<span>{it.title.year}</span>{/if}
                      <span>{kinds[it.title.kind]}</span>
                      {#if it.role !== 'main'}<span class="badge">{ROLE_LABELS[it.role]}</span>{/if}
                    </span>
                    {#if it.title.overview}<span class="ov">{it.title.overview}</span>{/if}
                  </span>
                </a>
              </li>
            {/if}
          {/each}
        </ol>
      {/if}
      {#if childItems.length}
        <div class="after" class:alone={!titleItems.length}>
          <TitleRail
            id="filhas"
            title={`Coleções em ${col.name}`}
            items={childItems.flatMap((i) => (i.type === 'collection' ? [{ id: i.collection.id, name: i.collection.name, posterUrl: i.collection.posterUrl, href: `/colecao/${i.collection.id}` }] : []))}
          />
        </div>
      {/if}
    {:else}
      <ul class="grid">
        {#each ordered as it (itemKey(it))}
          {@const t = it.type === 'title' ? it.title : null}
          <li><PosterCard href={hrefOf(it)} name={nameOf(it)} posterUrl={posterOf(it)} previewUrl={t?.previewUrl} ageRating={t?.ageRating} ageRatingSource={t?.ageRatingSource} quality={t?.quality} /></li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<p class="visually-hidden" role="status">{notice}</p>

<Confirm
  open={asking}
  title="Apagar esta coleção?"
  text="Os títulos e as coleções de dentro continuam no catálogo, só deixam de estar agrupados aqui. Esta ação não pode ser desfeita."
  confirmLabel="Apagar"
  danger
  onconfirm={destroy}
  oncancel={() => (asking = false)}
/>

<style>
  .top {
    position: relative;
    display: flex;
    align-items: flex-end;
    min-height: clamp(340px, 86vw, 440px);
    padding-top: var(--header-h);
    overflow: hidden;
    background: linear-gradient(to bottom, var(--surface), var(--bg));
  }
  .top.big {
    min-height: clamp(420px, 110vw, 560px);
  }
  /* sem fundo, nada a mostrar no alto: o cabeçalho encolhe até o conteúdo */
  .top.bare {
    min-height: 0;
    padding-top: calc(var(--header-h) + 32px);
  }
  .backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 20%;
  }
  .shade {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(to top, var(--bg) 0%, rgb(10 14 23 / 0.8) 38%, rgb(10 14 23 / 0.25) 75%),
      linear-gradient(to right, rgb(10 14 23 / 0.8) 0%, rgb(10 14 23 / 0.3) 50%, transparent 80%);
  }
  .inner {
    position: relative;
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr);
    gap: 20px;
    align-items: end;
    width: 100%;
    padding-bottom: 28px;
  }
  .big .inner {
    grid-template-columns: minmax(0, 1fr);
    padding-bottom: 36px;
  }
  .cover {
    display: block;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow-float);
  }
  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 8px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .head {
    display: grid;
    justify-items: start;
    gap: 10px;
    min-width: 0;
    max-width: 760px;
  }
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .crumbs a {
    color: var(--text);
    font-weight: 600;
    text-underline-offset: 3px;
  }
  /* 20 px de desenho; a área de toque cresce para cima e para baixo até --tap */
  .crumbs a {
    position: relative;
  }
  .crumbs a::after {
    content: '';
    position: absolute;
    inset: calc((1lh - var(--tap)) / 2) -4px;
  }
  .sep {
    color: var(--muted);
  }
  h1 {
    font-size: clamp(var(--text-2xl), 7vw, var(--text-3xl));
    line-height: 1.05;
    overflow-wrap: anywhere;
  }
  .big h1 {
    font-size: clamp(var(--text-3xl), 9vw, var(--text-5xl));
    letter-spacing: -0.035em;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .kind {
    color: var(--text);
    font-weight: 600;
  }
  .actions {
    margin-top: 6px;
  }
  .body {
    padding-top: 8px;
    padding-bottom: 96px;
  }
  .alert {
    margin: 8px 0;
    color: var(--bad);
  }
  .hint,
  .none {
    color: var(--muted);
    font-size: var(--text-sm);
  }

  /* universo e estúdio: as prateleiras já trazem a própria margem lateral */
  .shelves {
    display: grid;
    gap: 36px;
    margin-inline: calc(var(--gutter-start) * -1) calc(var(--gutter-end) * -1);
    padding-top: 16px;
  }
  .lone {
    display: grid;
    gap: 6px;
  }
  .lone h2,
  .bar h2 {
    font-size: var(--text-lg);
    letter-spacing: -0.015em;
  }
  .lone a {
    text-decoration: none;
  }
  .lone a:hover {
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  /* franquia e saga */
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 24px;
    margin: 16px 0 18px;
  }
  .order {
    display: inline-flex;
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
  }
  .order button {
    position: relative;
    min-height: calc(var(--tap) - 8px);
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  /* 36 px de desenho, a área de toque chega a --tap pela moldura */
  .order button::after {
    content: '';
    position: absolute;
    inset: -4px 0;
  }
  .order button:hover {
    color: var(--text);
  }
  .order button[aria-pressed='true'] {
    background: var(--text);
    color: var(--bg);
  }
  .story {
    display: grid;
    gap: 6px;
    max-width: 980px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .entry {
    display: grid;
    grid-template-columns: 2.25rem 200px minmax(0, 1fr);
    gap: 18px;
    align-items: center;
    padding: 10px 12px 10px 0;
    border-radius: var(--radius-lg);
    text-decoration: none;
    transition: background 0.2s var(--ease);
  }
  .entry:hover {
    background: var(--surface);
  }
  .num {
    color: var(--muted);
    font-size: var(--text-xl);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .still {
    display: block;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
  }
  .still img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .txt {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .ename {
    font-size: var(--text-lg);
    font-weight: 700;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .emeta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .badge {
    padding: 2px 10px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-pill);
    color: var(--accent);
    font-weight: 600;
  }
  .ov {
    display: -webkit-box;
    overflow: hidden;
    max-width: 68ch;
    color: var(--muted);
    font-size: var(--text-ui);
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .after {
    margin: 40px calc(var(--gutter-end) * -1) 0 calc(var(--gutter-start) * -1);
  }
  .after.alone {
    margin-top: 16px;
  }

  /* temática */
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(clamp(140px, 11vw, 190px), 1fr));
    gap: 32px 16px;
    margin: 0;
    padding: 16px 0 0;
    list-style: none;
  }

  /* edição */
  .edit {
    display: grid;
    gap: 20px;
    max-width: 880px;
    padding-top: 16px;
  }
  .panel {
    display: grid;
    gap: 12px;
    padding: 20px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .panel h2 {
    font-size: var(--text-lg);
  }
  .panel > .hint {
    margin-top: -6px;
  }
  label {
    display: block;
    margin-bottom: 6px;
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--muted);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .row input {
    flex: 1 1 240px;
    min-width: 0;
  }
  input:not([type='checkbox']),
  select {
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--text);
    font: inherit;
  }
  input::placeholder {
    color: var(--muted);
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  select:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }
  .items,
  .results {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: grid;
    grid-template-columns: 24px 40px minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 12px;
    padding: 6px 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .pos {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .thumb {
    display: block;
    width: 40px;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius-xs);
    background: var(--raised);
  }
  /* coleção: cartaz com uma borda de pilha, para se distinguir de título sem depender da cor */
  .thumb.stack {
    box-shadow:
      3px -3px 0 -1px var(--surface),
      3px -3px 0 0 var(--line);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .what {
    display: grid;
    min-width: 0;
  }
  .what a,
  .rname {
    font-weight: 600;
    text-decoration: none;
    overflow-wrap: anywhere;
  }
  .what a:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .sub {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .role select {
    max-width: 10.5rem;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 2px;
  }
  .add {
    display: grid;
    gap: 8px;
    margin-top: 8px;
    padding-top: 16px;
    border-top: 1px solid var(--line);
  }
  .add label {
    margin-bottom: 0;
  }
  .results li {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 6px 8px;
    border-radius: var(--radius);
  }
  .results li:hover {
    background: var(--raised);
  }
  .in {
    padding-inline: 12px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .picks {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 84px;
    gap: 10px;
    padding: 4px 4px 8px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
  }
  .pk {
    position: relative;
    display: block;
    aspect-ratio: 2 / 3;
    padding: 0;
    overflow: hidden;
    border: 2px solid transparent;
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--text);
    cursor: pointer;
  }
  .pk img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .pk[aria-pressed='true'] {
    border-color: var(--accent);
  }
  .pk[aria-pressed='true']::after {
    content: '';
    position: absolute;
    inset: 0;
    box-shadow: inset 0 0 0 2px var(--bg);
  }
  .use {
    display: flex;
    gap: 8px 20px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .use label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: var(--tap);
    margin: 0;
    color: var(--text);
    font-size: var(--text-md);
    font-weight: 600;
    cursor: pointer;
  }
  .use input {
    width: 20px;
    height: 20px;
    accent-color: var(--accent);
  }
  .end {
    gap: 8px 16px;
  }
  .danger :global(.btn) {
    color: var(--bad);
  }

  @media (max-width: 719px) {
    .entry {
      grid-template-columns: 1.75rem 120px minmax(0, 1fr);
      gap: 12px;
    }
    .num {
      font-size: var(--text-lg);
    }
    .ov {
      display: none;
    }
  }
  @media (max-width: 599px) {
    .order {
      width: 100%;
    }
    .order button {
      flex: 1;
      padding: 0 8px;
      font-size: var(--text-sm);
      white-space: nowrap;
    }
    .inner {
      grid-template-columns: 88px minmax(0, 1fr);
      gap: 14px;
    }
    .panel {
      padding: 16px 14px;
    }
    .item {
      grid-template-columns: 20px 36px minmax(0, 1fr);
      row-gap: 8px;
    }
    .thumb {
      width: 36px;
    }
    .role {
      grid-column: 2 / -1;
    }
    .role select {
      max-width: none;
      width: 100%;
    }
    .acts {
      grid-column: 1 / -1;
      justify-content: flex-start;
    }
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px 8px;
    }
  }
</style>
