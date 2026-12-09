<script lang="ts">
  import type { Setting } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { apiCall } from '../api';
  import { messageOf } from '../auth/session';
  import Button from '../ui/Button.svelte';
  import { dateTime } from './display';
  import { kindOf, parseDraft, sameValue, showValue, toDraft } from './settings-value';

  /** Uma configuração: descrição, valor (campo conforme o tipo), padrão e quem mudou por último. Cada linha é um formulário. */
  type Props = { setting: Setting; onsaved: (s: Setting) => void };
  let { setting, onsaved }: Props = $props();

  const kind = $derived(kindOf(setting));
  const key = $derived(`cfg-${setting.key.replace(/[^a-z0-9]+/gi, '-')}`);
  let checked = $state(false);
  let draft = $state('');
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);

  const fill = (s: Setting) => {
    checked = s.value === true;
    draft = toDraft(kindOf(s), s.value);
  };
  // o campo acompanha o valor gravado (a lista recarregou), sem apagar o que se digita em outra linha
  const stored = $derived(JSON.stringify(setting.value));
  $effect(() => {
    void stored;
    untrack(() => fill(setting));
  });

  async function save() {
    error = notice = '';
    let value: unknown = checked;
    if (kind !== 'boolean') {
      const r = parseDraft(kind, draft);
      if ('error' in r) {
        error = r.error;
        return void document.getElementById(key)?.focus();
      }
      value = r.value;
    }
    if (sameValue(value, setting.value)) {
      notice = 'Nada mudou.';
      return;
    }
    busy = true;
    try {
      const saved = await apiCall('updateSetting', { params: { key: setting.key }, body: { value } });
      fill(saved);
      onsaved(saved);
      notice = 'Salvo.';
    } catch (e) {
      error = messageOf(e);
    } finally {
      busy = false;
    }
  }
</script>

<form class="row" novalidate onsubmit={(e) => (e.preventDefault(), !busy && save())}>
  <div class="info">
    <h3><code>{setting.key}</code></h3>
    <p class="desc">{setting.description}</p>
    <p class="meta">
      Padrão: {showValue(setting.defaultValue)}.
      {#if setting.updatedAt}Alterada por {setting.updatedBy ?? 'uma conta que já não existe'} em {dateTime(setting.updatedAt)}.{:else}Usando o valor padrão.{/if}
    </p>
  </div>
  <div class="edit">
    {#if kind === 'boolean'}
      <label class="check"><input id={key} type="checkbox" bind:checked aria-describedby={error ? `${key}-erro` : undefined} />{checked ? 'Ligado' : 'Desligado'}</label>
    {:else if kind === 'json'}
      <label for={key}>Valor (JSON)</label>
      <textarea id={key} rows="4" bind:value={draft} spellcheck="false" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${key}-erro` : undefined}></textarea>
    {:else}
      <label for={key}>Valor</label>
      <input id={key} type="text" inputmode={kind === 'number' ? 'decimal' : undefined} bind:value={draft} autocomplete="off" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${key}-erro` : undefined} />
    {/if}
    <Button type="submit" variant="primary" loading={busy} aria-label={`Salvar ${setting.key}`}>Salvar</Button>
    {#if error}<p id="{key}-erro" class="error" role="alert">{error}</p>{/if}
    <p class="notice" role="status">{notice}</p>
  </div>
</form>

<style>
  .row {
    display: grid;
    gap: 12px;
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }
  .row:first-child {
    padding-top: 0;
    border-top: 0;
  }
  h3 {
    font-size: var(--text-md);
  }
  code {
    font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  }
  .desc {
    margin-top: 2px;
  }
  .meta,
  .notice {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .meta {
    margin-top: 4px;
  }
  .edit {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
    gap: 6px 10px;
  }
  .edit > label:not(.check) {
    grid-column: 1 / -1;
    font-weight: 600;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    font-weight: 600;
  }
  .check input {
    width: 22px;
    height: 22px;
    accent-color: var(--accent);
  }
  input[type='text'],
  textarea {
    min-width: 0;
    min-height: var(--tap);
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  textarea {
    font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
    font-size: var(--text-sm);
    resize: vertical;
  }
  input:focus-visible,
  textarea:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  input[aria-invalid='true'],
  textarea[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .error {
    grid-column: 1 / -1;
    color: var(--bad);
    font-size: var(--text-sm);
  }
  .notice {
    grid-column: 1 / -1;
    min-height: 1.4em;
  }
</style>
