<script lang="ts">
  import { ActivityEntity, type Activity } from '@friend-cine/shared';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../../lib/api';
  import ActivityItem from '../../lib/atividade/ActivityItem.svelte';
  import { entityNames, groupByDay } from '../../lib/atividade/activity-view';
  import Button from '../../lib/ui/Button.svelte';
  import EmptyState from '../../lib/ui/EmptyState.svelte';
  import ErrorState from '../../lib/ui/ErrorState.svelte';
  import Skeleton from '../../lib/ui/Skeleton.svelte';

  const PAGE_SIZE = 50;
  // filtros vivem na query string: ?tipo=title&pessoa=Ana
  const entity = $derived(ActivityEntity.safeParse(page.url.searchParams.get('tipo')).data);
  const actor = $derived(page.url.searchParams.get('pessoa')?.trim() || undefined);
  const filtered = $derived(!!entity || !!actor);

  let items = $state<Activity[]>([]);
  let total = $state(0);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let errorText = $state('');
  let more = $state(false);
  let attempt = $state(0);
  let people = $state<string[]>([]); // quem já apareceu, para o filtro não perder opções ao filtrar
  let seq = 0;

  async function fetchPage(n: number) {
    const mine = ++seq;
    if (n === 1) status = 'loading';
    else more = true;
    try {
      const r = await apiCall('listActivity', { query: { page: n, pageSize: PAGE_SIZE, entity, actor } });
      if (mine !== seq) return;
      items = n === 1 ? r.items : [...items, ...r.items];
      total = r.total;
      people = [...new Set([...people, ...r.items.map((a) => a.actor), ...(actor ? [actor] : [])])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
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
    void [entity, actor, attempt];
    untrack(() => fetchPage(1));
  });

  function setFilter(key: 'tipo' | 'pessoa', value: string) {
    const url = new URL(page.url.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    void goto(url, { replace: true, reset: false });
  }
  const clear = () => goto(page.url.pathname, { replace: true, reset: false });
  const groups = $derived(groupByDay(items));
</script>

<svelte:head><title>Atividade, Friend Cine</title></svelte:head>

<div class="page-top page-x wrap">
  <h1>Atividade</h1>
  <p class="lede">Quem mudou o quê, do mais recente para o mais antigo.</p>

  <div class="filters">
    <label>
      Tipo
      <select value={entity ?? ''} onchange={(e) => setFilter('tipo', e.currentTarget.value)}>
        <option value="">Tudo</option>
        {#each ActivityEntity.options as o (o)}<option value={o}>{entityNames[o].charAt(0).toLocaleUpperCase('pt-BR') + entityNames[o].slice(1)}</option>{/each}
      </select>
    </label>
    <label>
      Pessoa
      <select value={actor ?? ''} onchange={(e) => setFilter('pessoa', e.currentTarget.value)}>
        <option value="">Todas</option>
        {#each people as p (p)}<option value={p}>{p}</option>{/each}
      </select>
    </label>
    {#if filtered}<Button variant="ghost" onclick={clear}>Limpar filtros</Button>{/if}
  </div>

  {#if status === 'loading'}
    <div class="loading" aria-busy="true" aria-label="Carregando a atividade">
      {#each [0, 1, 2, 3, 4] as i (i)}<Skeleton height="52px" />{/each}
    </div>
  {:else if status === 'error'}
    <ErrorState message={errorText} onretry={() => attempt++} />
  {:else if items.length === 0}
    {#if filtered}
      <EmptyState title="Nada com esses filtros" text="Ninguém mexeu nisso ainda, ou o filtro está estreito demais.">
        <Button onclick={clear}>Limpar filtros</Button>
      </EmptyState>
    {:else}
      <EmptyState icon="activity" title="Nenhuma atividade ainda" text="Quando alguém editar um título, classificar um arquivo ou ativar uma versão, aparece aqui." />
    {/if}
  {:else}
    {#each groups as g (g.label)}
      <section aria-label={g.label}>
        <h2>{g.label}</h2>
        <ul>
          {#each g.items as item (item.id)}<ActivityItem {item} />{/each}
        </ul>
      </section>
    {/each}
    {#if errorText && !more && items.length < total}<p class="alert" role="alert">{errorText}</p>{/if}
    {#if items.length < total}
      <div class="more"><Button loading={more} onclick={() => fetchPage(Math.floor(items.length / PAGE_SIZE) + 1)}>Mostrar mais</Button></div>
    {/if}
  {/if}
</div>

<style>
  .wrap {
    max-width: 860px;
    margin-inline: auto;
    padding-bottom: 96px;
  }
  .lede {
    margin: 8px 0 24px;
    color: var(--muted);
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 12px 16px;
    margin-bottom: 24px;
  }
  label {
    display: grid;
    gap: 4px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  select {
    min-width: 180px;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--text);
    font-size: var(--text-md);
  }
  select:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  section {
    margin-top: 28px;
  }
  h2 {
    font-size: var(--text-lg);
  }
  h2::first-letter {
    text-transform: uppercase;
  }
  ul {
    margin: 8px 0 0;
    padding: 0;
  }
  .loading {
    display: grid;
    gap: 12px;
  }
  .more {
    display: flex;
    justify-content: center;
    margin-top: 32px;
  }
  .alert {
    margin-top: 16px;
    color: var(--bad);
  }
</style>
