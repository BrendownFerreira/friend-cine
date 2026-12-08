<script lang="ts">
  import type { Snippet } from 'svelte';
  import { acceptChip, blurChip, chipOptions, type Suggestion } from './chips';

  type Props = {
    id: string;
    label: string;
    values: string[];
    suggestions: Suggestion[];
    allowCreate?: boolean;
    describedby?: string;
    max?: number;
    inputEl?: HTMLInputElement;
    onadd?: (value: string) => void;
    /** conteúdo extra dentro da etiqueta, depois do texto (ex.: o papel da coleção) */
    extra?: Snippet<[value: string, index: number]>;
  };
  let { id, label, values = $bindable(), suggestions, allowCreate = true, describedby, max, inputEl = $bindable(), onadd, extra }: Props = $props();

  let text = $state('');
  let open = $state(false);
  let active = $state(0);
  let moved = $state(false); // o usuário navegou com as setas

  const options = $derived(chipOptions(text, values, suggestions, allowCreate));
  const shown = $derived(open && options.length > 0);
  // sem permissão de criar, texto que não bate com nada não pode sumir calado: a lista diz que não achou
  const none = $derived(open && !allowCreate && text.trim() !== '' && options.length === 0);
  const act = $derived(Math.min(active, Math.max(options.length - 1, 0)));
  const optId = (i: number) => `${id}-opt-${i}`;

  function add(v: string, t = acceptChip(v, values, suggestions, allowCreate)) {
    if (t === null || (max && t.length > max)) return;
    values = [...values, t];
    text = '';
    active = 0;
    moved = false;
    onadd?.(t);
  }
  function remove(i: number) {
    values = values.filter((_, j) => j !== i);
    inputEl?.focus();
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault(); // nunca envia o formulário
      if (shown && (text.trim() || moved)) add(options[act]?.label ?? text);
      else add(text);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!options.length) return;
      if (!open) open = true;
      else {
        active = (act + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        moved = true;
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        open = false;
      }
    } else if (e.key === 'Backspace' && !text && values.length) {
      values = values.slice(0, -1);
    }
  }
</script>

<div class="chips">
  <label for={id}>{label}</label>
  <div class="box">
    <!-- chave pelo índice: a API aceita valor repetido e a chave pelo valor derrubaria a tela -->
    {#each values as v, i (i)}
      <span class="chip">
        {v}
        {@render extra?.(v, i)}
        <button type="button" aria-label="Remover {v}" onclick={() => remove(i)}>
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
        </button>
      </span>
    {/each}
    <input
      {id}
      bind:this={inputEl}
      bind:value={text}
      role="combobox"
      aria-expanded={shown}
      aria-controls="{id}-list"
      aria-autocomplete="list"
      aria-activedescendant={shown ? optId(act) : undefined}
      aria-describedby={describedby}
      autocomplete="off"
      maxlength={max}
      oninput={() => {
        open = true;
        active = 0;
        moved = false;
      }}
      onfocus={() => (open = true)}
      onblur={() => {
        open = false;
        // ao sair só entra a opção que casa exato; o resto fica no campo (a sugestão da lista usa mousedown sem blur)
        if (text.trim()) add(text, blurChip(text, values, suggestions));
      }}
      {onkeydown}
    />
  </div>
  <ul id="{id}-list" role="listbox" aria-label={label} hidden={!shown}>
    {#each options as o, i (i)}
      <!-- mousedown evita o blur do campo antes do clique -->
      <li id={optId(i)} role="option" aria-selected={i === act} class:on={i === act} onmousedown={(e) => { e.preventDefault(); add(o.label); }}>
        {#if o.create}Criar “{o.label}”{:else}{o.label}{/if}
        {#if o.hint}<span class="hint">{o.hint}</span>{/if}
      </li>
    {/each}
  </ul>
  {#if none}<p class="none" role="status">Nenhum resultado para “{text.trim()}”.</p>{/if}
</div>

<style>
  .chips {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  label {
    font-weight: 600;
  }
  .box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-height: var(--tap);
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  .box:focus-within {
    border-color: var(--accent);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: 32px;
    padding: 0 4px 0 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--surface);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .chip button {
    position: relative;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }
  /* área de toque de --tap sem mudar o desenho: o botão continua com 28 px, a área clicável o ultrapassa */
  .chip button::after {
    content: '';
    position: absolute;
    inset: calc((28px - var(--tap)) / 2);
  }
  .chip button:hover {
    color: var(--bad);
    background: var(--raised);
  }
  .chip button:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }
  input {
    flex: 1 1 8rem;
    min-width: 8rem;
    min-height: var(--tap);
    padding: 0 6px;
    border: 0;
    background: transparent;
    outline: none;
  }
  ul {
    position: absolute;
    z-index: var(--z-raised);
    top: 100%;
    left: 0;
    right: 0;
    margin: 4px 0 0;
    padding: 4px;
    max-height: 16rem;
    overflow-y: auto;
    list-style: none;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow-pop);
  }
  ul[hidden] {
    display: none;
  }
  .none {
    position: absolute;
    z-index: var(--z-raised);
    top: 100%;
    left: 0;
    right: 0;
    margin: 4px 0 0;
    padding: 10px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--muted);
    font-size: var(--text-sm);
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: center;
    min-height: 40px;
    padding: 0 10px;
    border-radius: var(--radius-xs);
    cursor: pointer;
  }
  li.on {
    background: var(--accent);
    color: var(--on-accent);
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  li.on .hint {
    color: var(--on-accent);
  }
</style>
