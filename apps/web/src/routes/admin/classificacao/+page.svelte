<script lang="ts">
  import { tick } from 'svelte';
  import { tabTarget } from '../../../lib/classificacao/classificacao';
  import CategoriesPanel from '../../../lib/classificacao/CategoriesPanel.svelte';
  import GenresPanel from '../../../lib/classificacao/GenresPanel.svelte';
  import TagsPanel from '../../../lib/classificacao/TagsPanel.svelte';
  import TmdbRefreshAll from '../../../lib/classificacao/TmdbRefreshAll.svelte';

  const tabs = [
    { id: 'categorias', label: 'Categorias' },
    { id: 'generos', label: 'Gêneros' },
    { id: 'tags', label: 'Tags' },
  ] as const;
  type TabId = (typeof tabs)[number]['id'];

  let tab = $state<TabId>('categorias');
  let notice = $state('');

  // Abas com ativação automática: as setas, Home e End movem o foco e já trocam de aba (padrão WAI-ARIA).
  async function onkey(e: KeyboardEvent) {
    const to = tabTarget(e.key, tabs.findIndex((t) => t.id === tab), tabs.length, e);
    if (to === null) return;
    e.preventDefault();
    tab = tabs[to]!.id;
    notice = '';
    await tick();
    document.getElementById(`aba-${tab}`)?.focus();
  }
</script>

<svelte:head><title>Classificação | Administração | Friend Cine</title></svelte:head>

<div class="wrap">
  <h1>Classificação</h1>
  <p class="intro">Os nomes que os títulos usam para se organizar. Cada um tem nome em pt-BR e em en; a tela mostra o pt-BR e, sem ele, o en.</p>
  <TmdbRefreshAll />

  <div class="tabs" role="tablist" aria-label="Classificação">
    {#each tabs as t (t.id)}
      <button role="tab" id="aba-{t.id}" type="button" aria-selected={tab === t.id} aria-controls="painel-{t.id}" tabindex={tab === t.id ? 0 : -1} onkeydown={onkey} onclick={() => ((tab = t.id), (notice = ''))}>{t.label}</button>
    {/each}
  </div>

  {#each tabs as t (t.id)}
    <div class="panel" id="painel-{t.id}" role="tabpanel" aria-labelledby="aba-{t.id}" tabindex="-1" hidden={tab !== t.id}>
      {#if tab === t.id}
        {#if t.id === 'categorias'}<CategoriesPanel onnotice={(s) => (notice = s)} />
        {:else if t.id === 'generos'}<GenresPanel onnotice={(s) => (notice = s)} />
        {:else}<TagsPanel onnotice={(s) => (notice = s)} />{/if}
      {/if}
    </div>
  {/each}
</div>

<p class="visually-hidden" role="status">{notice}</p>

<style>
  .wrap {
    padding-bottom: 96px;
  }
  .intro {
    max-width: 62ch;
    margin: 8px 0 24px;
    color: var(--muted);
  }
  .tabs {
    display: flex;
    gap: 4px;
    margin-bottom: 28px;
    border-bottom: 1px solid var(--line);
    overflow-x: auto;
  }
  .tabs button {
    min-height: var(--tap);
    padding: 0 20px;
    border: 0;
    border-bottom: 3px solid transparent;
    background: none;
    color: var(--muted);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .tabs button:hover {
    color: var(--text);
  }
  .tabs button[aria-selected='true'] {
    border-bottom-color: var(--accent);
    color: var(--text);
  }
  .panel:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 4px;
  }
  .panel[hidden] {
    display: none;
  }
  @media (max-width: 599px) {
    .tabs button {
      flex: 1;
      padding: 0 8px;
    }
  }
</style>
