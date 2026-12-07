<script lang="ts">
  import Button from '../ui/Button.svelte';
  import IncomingRow from './IncomingRow.svelte';
  import type { CatalogState, Row } from './incoming-view';

  type Props = { rows: Row[]; catalog: CatalogState; working: boolean; onconfirm: () => void; ondiscard: () => void };
  let { rows = $bindable(), catalog, working, onconfirm, ondiscard }: Props = $props();

  const picked = $derived(rows.filter((r) => r.selected).length);
  const all = $derived(rows.length > 0 && picked === rows.length);
  const toggleAll = (on: boolean) => rows.forEach((r) => (r.selected = on));
</script>

<div class="bar" role="toolbar" aria-label="Ações sobre os selecionados">
  <label class="all">
    <input type="checkbox" checked={all} indeterminate={picked > 0 && !all} disabled={working} onchange={(e) => toggleAll(e.currentTarget.checked)} />
    <span>Selecionar todos</span>
  </label>
  <p class="count" aria-live="polite">{picked ? `${picked} ${picked === 1 ? 'selecionado' : 'selecionados'}` : 'Marque os arquivos para confirmar ou descartar.'}</p>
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

<style>
  .bar {
    position: sticky;
    z-index: 5;
    top: var(--header-h);
    display: grid;
    gap: 4px 16px;
    margin-bottom: 16px;
    padding: 8px 16px;
    border: 1px solid var(--line);
    border-radius: 12px;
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
  .all input {
    width: 20px;
    height: 20px;
    accent-color: var(--text);
  }
  .count {
    color: var(--muted);
    font-size: 0.9375rem;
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
  @container (min-width: 760px) {
    .bar {
      grid-template-columns: auto 1fr auto;
      align-items: center;
    }
  }
</style>
