<script lang="ts">
  import Button from '../ui/Button.svelte';
  import IncomingRow from './IncomingRow.svelte';
  import { rowState, type CatalogState, type IncomingFile, type Row } from './incoming-view';

  type Props = {
    rows: Row[];
    catalog: CatalogState;
    working: boolean;
    onconfirm: () => void;
    onconfirmone: (id: number) => void;
    onidentified: (item: IncomingFile) => void;
    ondiscard: () => void;
  };
  let { rows = $bindable(), catalog, working, onconfirm, onconfirmone, onidentified, ondiscard }: Props = $props();

  type Filter = 'all' | 'ready' | 'review';
  const filters: { value: Filter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'ready', label: 'Prontos' },
    { value: 'review', label: 'Para revisar' },
  ];
  const tones = $derived(rows.map((r) => rowState(r).tone));
  const counts = $derived({
    all: rows.length,
    ready: tones.filter((t) => t === 'ready').length,
    review: tones.filter((t) => t === 'review' || t === 'error').length,
  });
  const fits = (f: Filter, i: number) => f === 'all' || (f === 'ready' ? tones[i] === 'ready' : tones[i] === 'review' || tones[i] === 'error');

  let filter = $state<Filter>('all');
  // quem entra no filtro é decidido no clique: a linha que muda de estado durante a revisão não some debaixo do dedo
  let shown = $state<Set<number> | null>(null);
  const visible = (r: Row) => shown === null || shown.has(r.id);
  function setFilter(f: Filter) {
    filter = f;
    shown = f === 'all' ? null : new Set(rows.filter((_, i) => fits(f, i)).map((r) => r.id));
    // nada fica marcado fora da vista: o lote age só sobre o que a pessoa vê
    for (const r of rows) if (!visible(r)) r.selected = false;
  }

  const inView = $derived(rows.filter(visible));
  const picked = $derived(rows.filter((r) => r.selected).length);
  const all = $derived(inView.length > 0 && inView.every((r) => r.selected));
  const toggleAll = (on: boolean) => inView.forEach((r) => (r.selected = on));
  const readyInView = $derived(rows.filter((r, i) => visible(r) && tones[i] === 'ready'));
  const pickReady = () => rows.forEach((r, i) => (r.selected = visible(r) && tones[i] === 'ready'));
  const pickedText = $derived(`${picked} ${picked === 1 ? 'selecionado' : 'selecionados'}`);
</script>

<div class="bar" role="toolbar" aria-label="Seleção e filtro da lista">
  <label class="all">
    <input type="checkbox" checked={all} indeterminate={picked > 0 && !all} disabled={working || !inView.length} onchange={(e) => toggleAll(e.currentTarget.checked)} />
    <span class="visually-hidden">Marcar todos os arquivos visíveis</span>
  </label>
  <div class="filters" role="group" aria-label="Mostrar">
    {#each filters as f (f.value)}
      <button type="button" aria-pressed={filter === f.value} onclick={() => setFilter(f.value)}>
        {f.label} <span class="n">{counts[f.value]}</span>
      </button>
    {/each}
  </div>
  <div class="acts">
    <p class="count" aria-live="polite">{picked ? pickedText : ''}</p>
    {#if picked}
      <span class="batch">
        <Button variant="ghost" disabled={working} onclick={ondiscard}>Descartar</Button>
        <Button variant="primary" icon="check" loading={working} onclick={onconfirm}>Confirmar {picked}</Button>
      </span>
      <Button variant="ghost" class="clear" disabled={working} onclick={() => toggleAll(false)}>Desmarcar</Button>
    {:else}
      <Button variant="secondary" icon="check" disabled={working || !readyInView.length} onclick={pickReady}>Selecionar os prontos</Button>
    {/if}
  </div>
</div>

<ul class="rows" class:cut={!inView.length} aria-label="Arquivos esperando classificação">
  {#each rows as row, i (row.id)}
    <!-- fora do filtro a linha só se esconde: o que foi buscado e editado nela continua -->
    <IncomingRow bind:row={rows[i]!} {catalog} disabled={working} hidden={!visible(row)} onconfirm={onconfirmone} {onidentified} />
  {/each}
</ul>
{#if !inView.length}
  <div class="none">
    <p>{filter === 'ready' ? 'Nenhum arquivo pronto neste recorte.' : 'Nada para revisar neste recorte.'}</p>
    <Button variant="ghost" onclick={() => setFilter('all')}>Mostrar todos</Button>
  </div>
{/if}

<!-- no celular a lista passa de uma tela: com algo marcado, as ações ficam no rodapé, perto dos itens -->
{#if picked}
  <div class="dock" role="toolbar" aria-label="Ações sobre os selecionados, no rodapé">
    <p class="dock-count">{pickedText}</p>
    <Button variant="ghost" disabled={working} onclick={ondiscard}>Descartar</Button>
    <Button variant="primary" loading={working} onclick={onconfirm}>Confirmar</Button>
  </div>
{/if}

<style>
  .bar {
    position: sticky;
    z-index: var(--z-raised);
    top: var(--header-h);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 8px 12px 8px 8px;
    border: 1px solid var(--line);
    border-bottom: 0;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    background: color-mix(in srgb, var(--surface) 94%, transparent);
    backdrop-filter: blur(12px);
  }
  /* a caixa do topo fica na coluna das caixas das linhas */
  .all {
    display: grid;
    place-items: center;
    width: 44px;
    min-height: var(--tap);
    font-weight: 600;
    cursor: pointer;
  }
  /* a caixa desenhada fica em 20 px; o alvo de toque é o rótulo inteiro, com 44 px de altura */
  .all input {
    width: 20px;
    height: 20px;
    accent-color: var(--accent);
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .filters button {
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  .filters button:hover {
    color: var(--text);
  }
  .filters button[aria-pressed='true'] {
    border-color: var(--line);
    background: var(--raised);
    color: var(--text);
  }
  .n {
    margin-left: 4px;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }
  .batch {
    display: flex;
    gap: 8px;
  }
  .acts :global(.clear) {
    display: none;
  }
  .count {
    font-size: var(--text-ui);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .count:empty {
    display: none;
  }
  .rows {
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
    background: var(--surface);
    list-style: none;
  }
  .none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 12px 16px;
    border: 1px solid var(--line);
    border-top: 0;
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
    color: var(--muted);
  }
  .rows.cut {
    border-bottom: 0;
    border-radius: 0;
  }
  .dock {
    display: none;
  }
  @media (max-width: 759px) {
    /* o rodapé assume as ações: a barra do topo deixa de grudar e não come duas faixas da tela */
    .bar {
      position: static;
    }
    .bar {
      gap: 4px 0;
    }
    .filters {
      gap: 0;
    }
    .filters button {
      padding: 0 10px;
    }
    .bar .acts {
      width: 100%;
      margin-left: 0;
      padding: 4px 0 4px 4px;
    }
    /* com algo marcado, Descartar e Confirmar moram no rodapé; aqui fica a contagem e o desfazer da seleção */
    .batch {
      display: none;
    }
    .acts :global(.clear) {
      display: inline-flex;
    }
    .dock {
      position: fixed;
      inset: auto 0 0;
      z-index: var(--z-header);
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px var(--gutter-end) calc(12px + var(--safe-bottom)) var(--gutter-start);
      border-top: 1px solid var(--line);
      background: color-mix(in srgb, var(--surface) 94%, transparent);
      backdrop-filter: blur(12px);
    }
    /* 390 px tem de caber contagem e dois botões numa linha */
    .dock :global(button) {
      padding-inline: 16px;
    }
    .dock-count {
      flex: 1;
      min-width: 0;
      white-space: nowrap;
      font-size: var(--text-ui);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
  }
  @media (max-width: 759px) and (prefers-reduced-motion: no-preference) {
    .dock {
      animation: dock-in 0.2s var(--ease);
    }
  }
  @keyframes dock-in {
    from {
      transform: translateY(100%);
    }
  }
</style>
