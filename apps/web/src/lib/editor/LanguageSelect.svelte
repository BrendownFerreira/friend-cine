<script lang="ts">
  import { COMMON_LANGUAGES, LanguageCodeSchema } from '@friend-cine/shared';
  import { languageName } from './tracks';

  // Idioma da faixa: lista curta legível, o código atual se ficar fora dela e "Outro…" para digitar um código.
  type Props = { value: string; id: string; onchange: (code: string) => void; disabled?: boolean };
  let { value, id, onchange, disabled }: Props = $props();

  const OTHER = '__outro__';
  const name = (c: string) => (c === 'und' ? 'Indefinido' : languageName(c));
  const codes = $derived(COMMON_LANGUAGES.includes(value) ? [...COMMON_LANGUAGES] : [value, ...COMMON_LANGUAGES]);

  let other = $state(false);
  let draft = $state('');
  let error = $state('');

  function pick(e: Event & { currentTarget: HTMLSelectElement }) {
    if (e.currentTarget.value === OTHER) {
      other = true;
      draft = '';
      error = '';
    } else if (e.currentTarget.value !== value) onchange(e.currentTarget.value);
  }
  function commit() {
    if (!other) return;
    const r = LanguageCodeSchema.safeParse(draft.trim());
    if (!r.success) return void (error = 'Use um código como pt-BR, en ou es-419.');
    other = false;
    error = '';
    if (r.data !== value) onchange(r.data);
  }
  function cancel() {
    other = false;
    error = '';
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
      onblur={commit}
      onkeydown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      }}
    />
    {#if error}<p id="{id}-e" class="err" role="alert">{error}</p>{/if}
  {:else}
    <select {id} {value} {disabled} onchange={pick}>
      {#each codes as c (c)}<option value={c}>{name(c)}</option>{/each}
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
    font-size: 0.9375rem;
  }
</style>
