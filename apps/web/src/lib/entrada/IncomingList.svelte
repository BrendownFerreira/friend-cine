<script lang="ts">
  import Button from '../ui/Button.svelte';
  import IncomingRow from './IncomingRow.svelte';
  import type { CatalogState, Row } from './incoming-view';

  type Props = { rows: Row[]; catalog: CatalogState; working: boolean; onconfirm: () => void; ondiscard: () => void };
  let { rows = $bindable(), catalog, working, onconfirm, ondiscard }: Props = $props();

  const picked = $derived(rows.filter((r) => r.selected).length);
  const all = $derived(rows.length > 0 && picked === rows.length);
  const toggleAll = (on: boolean) => rows.forEach((r) => (r.selected = on));
  const pickedText = $derived(`${picked} ${picked === 1 ? 'selecionado' : 'selecionados'}`);
</script>

<div class="bar" role="toolbar" aria-label="Ações sobre os selecionados">
  <label class="all">
    <input type="checkbox" checked={all} indeterminate={picked > 0 && !all} disabled={working} onchange={(e) => toggleAll(e.currentTarget.checked)} />
    <span>Selecionar todos</span>
  </label>
  <p class="count" aria-live="polite">{picked ? pickedText : 'Marque os arquivos para confirmar ou descartar.'}</p>
  <div class="acts">
    <Button variant="ghost" disabled={!picked || working} onclick={ondiscard}>Descartar</Button>
    <Button variant="primary" icon="check" loading={working} disabled={!picked} onclick={onconfirm}>Confirmar selecionados</Button>
  </div>
</div>

<ul class="rows" aria-label="Arquivos esperando classificação">
  {#each rows as row, i (row.id)}
    <IncomingRow bind:row={rows[i]!} {catalog} disabled={working} />
  {/each}
</ul>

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
    display: grid;
    gap: 4px 16px;
    margin-bottom: 16px;
    padding: 8px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: color-mix(in srgb, var(--surface) 94%, transparent);
    backdrop-filter: blur(12px);
  }
  .all {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    font-weight: 600;
    cursor: pointer;
  }
  /* a caixa desenhada fica em 20 px; o alvo de toque é o rótulo inteiro, com 44 px de altura */
  .all input {
    width: 20px;
    height: 20px;
    accent-color: var(--text);
  }
  .count {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .rows {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .dock {
    display: none;
  }
  @media (max-width: 759px) {
    /* o rodapé assume as ações: a barra do topo deixa de grudar e não come duas faixas da tela */
    .bar {
      position: static;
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
  @container (min-width: 760px) {
    .bar {
      grid-template-columns: auto 1fr auto;
      align-items: center;
    }
  }
</style>
