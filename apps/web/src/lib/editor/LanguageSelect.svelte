<script lang="ts">
  import { tick } from 'svelte';
  import { COMMON_LANGUAGES, LanguageCodeSchema } from '@friend-cine/shared';
  import { languageName } from './tracks';

  // Idioma da faixa: lista curta legível, o código atual se ficar fora dela e "Outro…" para digitar um código.
  type Props = { value: string; id: string; onchange: (code: string) => void | Promise<void>; disabled?: boolean };
  let { value, id, onchange, disabled }: Props = $props();

  const OTHER = '__outro__';
  const codes = $derived(COMMON_LANGUAGES.includes(value) ? [...COMMON_LANGUAGES] : [value, ...COMMON_LANGUAGES]);

  let other = $state(false);
  let draft = $state('');
  let error = $state('');

  async function pick(e: Event & { currentTarget: HTMLSelectElement }) {
    const el = e.currentTarget;
    if (el.value === OTHER) {
      other = true;
      draft = '';
      error = '';
      return;
    }
    await onchange(el.value); // quem recebe decide se mudou (a fila pode ter outro valor pendente)
    el.value = value; // falha ou troca ignorada: o select mostra o idioma gravado
  }
  async function leave(refocus: boolean) {
    other = false;
    error = '';
    if (!refocus) return;
    await tick();
    document.getElementById(id)?.focus();
  }
  function commit(refocus = false) {
    if (!other) return;
    const text = draft.trim();
    if (!text) return void leave(refocus);
    const r = LanguageCodeSchema.safeParse(text);
    if (!r.success) return void (error = 'Use um código como pt-BR, en ou es-419.');
    void leave(refocus);
    void onchange(r.data);
  }
  function focusOnMount(node: HTMLElement) {
    node.focus();
  }
</script>

<div class="lang-select">
  {#if other}
    <input
      {id}
      use:focusOnMount
      bind:value={draft}
      maxlength="12"
      autocomplete="off"
      placeholder="Código (ex.: pt-BR)"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? `${id}-e` : undefined}
      {disabled}
      onblur={() => commit()}
      onkeydown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          void leave(true);
        }
      }}
    />
    {#if error}<p id="{id}-e" class="err" role="alert">{error}</p>{/if}
  {:else}
    <select {id} {value} {disabled} onchange={pick}>
      {#each codes as c (c)}<option value={c}>{languageName(c)}</option>{/each}
      <option value={OTHER}>Outro…</option>
    </select>
  {/if}
</div>

<style>
  select,
  input {
    width: 100%;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  select:focus-visible,
  input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .err {
    margin-top: 4px;
    color: var(--bad);
    font-size: var(--text-ui);
  }
</style>
