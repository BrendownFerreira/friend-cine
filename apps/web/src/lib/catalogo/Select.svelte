<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../ui/Icon.svelte';

  // Lista própria no lugar do <select>: o nativo prende as setas (a navegação espacial o deixa em paz).
  type Props = { label: string; value: string; allLabel: string; options: string[]; onchange: (v: string) => void };
  let { label, value, allLabel, options, onchange }: Props = $props();

  let open = $state(false);
  let root: HTMLElement | undefined = $state();
  let trigger: HTMLButtonElement | undefined = $state();
  let list: HTMLElement | undefined = $state();
  // valor vindo da URL e fora da lista (?ano=1999) continua aparecendo como escolhido
  const all = $derived(value && !options.includes(value) ? [value, ...options] : options);
  const shown = $derived(value || allLabel);

  async function show() {
    open = true;
    await tick();
    (list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('button'))?.focus();
  }
  function close(refocus = true) {
    open = false;
    if (refocus) trigger?.focus();
  }
  function pick(v: string) {
    close();
    onchange(v);
  }
  $effect(() => {
    const layer = list;
    if (!layer) return;
    const back = () => close();
    layer.addEventListener('nav:close', back);
    return () => layer.removeEventListener('nav:close', back);
  });
  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => root && !root.contains(e.target as Node) && close(false);
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  });
</script>

<div class="select" bind:this={root} onfocusout={(e) => open && !root?.contains(e.relatedTarget as Node | null) && close(false)}>
  <button bind:this={trigger} type="button" class="trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${shown}`} onclick={() => (open ? close() : show())}>
    <span class="value" class:all={!value}>{shown}</span>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
  </button>
  {#if open}
    <div class="pop" role="listbox" aria-label={label} data-nav-layer bind:this={list} tabindex="-1">
      {#each [{ v: '', t: allLabel }, ...all.map((o) => ({ v: o, t: o }))] as o (o.v)}
        <button type="button" role="option" aria-selected={o.v === value} onclick={() => pick(o.v)}>
          <span>{o.t}</span>
          {#if o.v === value}<Icon name="check" size={16} />{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .select {
    position: relative;
  }
  .trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--text);
    cursor: pointer;
  }
  .trigger:hover {
    border-color: var(--muted);
  }
  .trigger:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .all,
  svg {
    color: var(--muted);
  }
  .pop {
    position: absolute;
    z-index: var(--z-menu);
    inset: calc(100% + 6px) auto auto 0;
    /* rótulo longo ("Fantasia › Isekai") não quebra: a lista cresce além do botão, até caber na tela */
    width: max-content;
    min-width: max(100%, 200px);
    max-width: min(320px, calc(100vw - var(--gutter-start) - var(--gutter-end)));
    max-height: min(320px, 50vh);
    overflow-y: auto;
    padding: 6px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-float);
    outline: none;
  }
  .pop button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: var(--tap);
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  .pop button:hover {
    background: var(--raised);
  }
  .pop button:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: -3px;
  }
  .pop button[aria-selected='true'] {
    font-weight: 700;
  }
  @media (min-width: 900px) {
    .pop {
      min-width: max(100%, 240px);
    }
  }
</style>
