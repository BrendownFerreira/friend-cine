<script lang="ts">
  import { TitleKind, type TitleListItem } from '@friend-cine/shared';
  import { onDestroy, untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../../lib/api';
  import { canOpenIncoming } from '../../../lib/admin/access';
  import { filterTitles, NO_QUALITY, qualityChoices, type ReadyFilter } from '../../../lib/admin/titles-list';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../../lib/ui/Skeleton.svelte';

  const PAGE_SIZE = 50;
  const kinds = { movie: 'Filme', series: 'Série', other: 'Outro' } as const;

  // a busca e o formato vão para a API; a qualidade e a versão pronta filtram o que já veio
  let q = $state('');
  let applied = $state('');
  let kind = $state<TitleKind | ''>('');
  let quality = $state('');
  let ready = $state<ReadyFilter>('all');
  let sort = $state<'name' | 'createdAt' | 'year'>('name');

  let items = $state<TitleListItem[]>([]);
  let total = $state(0);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let errorText = $state('');
  let more = $state(false);
  let attempt = $state(0);
  let seq = 0;

  // a busca espera a pessoa parar de digitar; Enter não faz nada além do que a digitação já fez
  let timer: ReturnType<typeof setTimeout> | undefined;
  const typed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (applied = q.trim()), 300);
  };
  onDestroy(() => clearTimeout(timer));

  async function fetchPage(n: number) {
    const mine = ++seq;
    errorText = '';
    if (n === 1) status = 'loading';
    else more = true;
    try {
      const r = await apiCall('listTitles', { query: { page: n, pageSize: PAGE_SIZE, sort, q: applied || undefined, kind: kind || undefined } });
      if (mine !== seq) return;
      items = n === 1 ? r.items : [...items, ...r.items.filter((t) => !items.some((i) => i.id === t.id))];
      total = r.total;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      errorText = e instanceof ApiClientError ? e.message : 'Algo deu errado.';
      if (n === 1) status = 'error';
    } finally {
      if (mine === seq) more = false;
    }
  }
  $effect(() => {
    void [applied, kind, sort, attempt];
    untrack(() => fetchPage(1));
  });

  const shown = $derived(filterTitles(items, quality, ready));
  const choices = $derived(qualityChoices(items));
  const clientFiltered = $derived(!!quality || ready !== 'all');
  const filtered = $derived(!!applied || !!kind || clientFiltered || !!q.trim());
  // filtrar por qualidade só faz sentido sobre a lista inteira: o que falta vem sozinho
  $effect(() => {
    if (clientFiltered && status === 'ready' && !more && !errorText && items.length < total) void untrack(() => fetchPage(Math.floor(items.length / PAGE_SIZE) + 1));
  });
  // a qualidade escolhida some das opções (a busca mudou): volta a "todas"
  $effect(() => {
    if (quality && quality !== NO_QUALITY && !choices.includes(quality) && status === 'ready') quality = '';
  });

  function clear() {
    q = applied = '';
    kind = '';
    quality = '';
    ready = 'all';
  }
  const count = (n: number) => `${n} ${n === 1 ? 'título' : 'títulos'}`;
  const summary = $derived(status !== 'ready' ? '' : clientFiltered && items.length < total ? `Procurando entre ${count(total)}…` : filtered ? `${count(shown.length)}${shown.length !== total ? ` (de ${count(total)} na busca)` : ''}` : count(total));
</script>

<svelte:head><title>Títulos | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <header class="head">
    <h1>Títulos</h1>
    <p class="count" role="status" aria-live="polite">{summary}</p>
  </header>

  <div class="filters" role="search" aria-label="Filtrar títulos">
    <div class="field grow">
      <label for="f-busca">Buscar pelo nome</label>
      <input id="f-busca" type="search" bind:value={q} oninput={typed} onkeydown={(e) => e.key === 'Enter' && e.preventDefault()} maxlength="120" autocomplete="off" placeholder="Nome do título" />
    </div>
    <div class="field">
      <label for="f-formato">Formato</label>
      <select id="f-formato" bind:value={kind}>
        <option value="">Todos</option>
        {#each TitleKind.options as k (k)}<option value={k}>{kinds[k]}</option>{/each}
      </select>
    </div>
    <div class="field">
      <label for="f-qualidade">Qualidade</label>
      <select id="f-qualidade" bind:value={quality}>
        <option value="">Todas</option>
        {#each choices as c (c)}<option value={c}>{c}</option>{/each}
        <option value={NO_QUALITY}>Sem qualidade</option>
      </select>
    </div>
    <div class="field">
      <label for="f-pronta">Versão pronta</label>
      <select id="f-pronta" bind:value={ready}>
        <option value="all">Tudo</option>
        <option value="ready">Com versão pronta</option>
        <option value="none">Sem versão pronta</option>
      </select>
    </div>
    <div class="field">
      <label for="f-ordem">Ordenar por</label>
      <select id="f-ordem" bind:value={sort}>
        <option value="name">Nome</option>
        <option value="createdAt">Adicionados por último</option>
        <option value="year">Ano</option>
      </select>
    </div>
    {#if filtered}<Button variant="ghost" onclick={clear}>Limpar filtros</Button>{/if}
  </div>

  {#if status === 'loading'}
    <div class="loading" aria-busy="true" aria-label="Carregando os títulos">
      {#each [0, 1, 2, 3, 4, 5] as i (i)}<Skeleton height="48px" />{/each}
    </div>
  {:else if status === 'error'}
    <ErrorState message={errorText} onretry={() => attempt++} />
  {:else if shown.length === 0 && (clientFiltered && items.length < total)}
    <div class="loading" aria-busy="true" aria-label="Procurando nos títulos"><Skeleton height="48px" /></div>
  {:else if shown.length === 0}
    {#if filtered}
      <EmptyState illustration="Busca" title="Nada com esses filtros" text="Nenhum título combina com a busca. Tente outro nome ou limpe os filtros.">
        <Button onclick={clear}>Limpar filtros</Button>
      </EmptyState>
    {:else}
      <EmptyState illustration="TelaVazia" icon="play" title="Nenhum título ainda" text="Os títulos nascem quando os arquivos da Entrada são classificados.">
        {#if $canOpenIncoming}<Button variant="primary" href="/admin/entrada">Ir para a Entrada</Button>{/if}
      </EmptyState>
    {/if}
  {:else}
    <div class="cols" aria-hidden="true"><span>Título</span><span>Formato</span><span>Ano</span><span>Qualidade</span></div>
    <ul class="rows">
      {#each shown as t (t.id)}
        <li>
          <a class="name" href={`/admin/titulos/${t.id}`}>{t.name}<span class="visually-hidden">: editar</span></a>
          <span class="kind">{kinds[t.kind]}</span>
          <span class="year">{t.year ?? '—'}</span>
          <span class="quality" class:none={!t.quality}>{t.quality ?? 'Sem versão pronta'}</span>
        </li>
      {/each}
    </ul>
    {#if errorText}<p class="alert" role="alert">{errorText}</p>{/if}
    {#if !clientFiltered && items.length < total}
      <div class="more"><Button loading={more} onclick={() => fetchPage(Math.floor(items.length / PAGE_SIZE) + 1)}>Carregar mais</Button></div>
    {/if}
  {/if}
</div>

<style>
  .wrap {
    padding-bottom: 48px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 16px;
    margin-bottom: 16px;
  }
  .count {
    min-height: 1.5em;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 12px;
    margin-bottom: 16px;
  }
  .field {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .field.grow {
    flex: 1 1 240px;
  }
  label {
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 700;
  }
  input,
  select {
    min-width: 0;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  input:focus-visible,
  select:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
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
    grid-template-columns: auto auto minmax(0, 1fr);
    justify-content: start;
    align-items: center;
    gap: 0 14px;
    padding: 4px 0;
    border-bottom: 1px solid var(--line);
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .rows li:hover {
    background: var(--surface);
  }
  .name {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    min-height: var(--tap);
    color: var(--text);
    font-size: var(--text-ui);
    font-weight: 600;
    overflow-wrap: anywhere;
    text-decoration: none;
  }
  .name:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .quality.none {
    font-style: italic;
  }
  .more {
    display: flex;
    justify-content: center;
    margin-top: 24px;
  }
  .alert {
    margin-top: 16px;
    color: var(--bad);
  }

  @media (min-width: 960px) {
    input,
    select {
      min-height: 38px;
    }
    .cols,
    .rows li {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 96px 64px 150px;
      gap: 0 16px;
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
      padding-block: 0;
    }
    .name {
      grid-column: auto;
      min-height: 40px;
    }
  }
</style>
