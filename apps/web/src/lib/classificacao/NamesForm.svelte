<script lang="ts">
  import { GENRE_MAX, type LabelNames } from '@friend-cine/shared';
  import type { Snippet } from 'svelte';
  import { ApiClientError } from '../api';
  import Button from '../ui/Button.svelte';
  import { namesFrom } from './classificacao';

  // Nome em pt-BR e em en, mais o que cada eixo acrescenta (pai, categoria) em `children`.
  // `onsubmit` devolve a promessa do pedido; a falha dele aparece aqui, sob os campos.
  type Props = {
    names?: LabelNames;
    submitLabel: string;
    clearOnDone?: boolean;
    focusFirst?: boolean;
    onsubmit: (names: LabelNames) => Promise<unknown>;
    oncancel?: () => void;
    children?: Snippet;
  };
  let { names = {}, submitLabel, clearOnDone = false, focusFirst = false, onsubmit, oncancel, children }: Props = $props();

  // os campos começam com os nomes de quando o formulário abriu; depois o dono edita
  // svelte-ignore state_referenced_locally
  let pt = $state(names['pt-BR'] ?? '');
  // svelte-ignore state_referenced_locally
  let en = $state(names.en ?? '');
  let busy = $state(false);
  let error = $state('');
  const uid = $props.id();

  function focusOnMount(node: HTMLElement) {
    if (focusFirst) node.focus({ preventScroll: true });
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    const r = namesFrom(names, pt, en);
    if ('error' in r) {
      error = r.error;
      return;
    }
    busy = true;
    error = '';
    try {
      await onsubmit(r.names);
      if (clearOnDone) {
        pt = '';
        en = '';
      }
    } catch (err) {
      error = err instanceof ApiClientError ? err.message : 'Algo deu errado.';
    } finally {
      busy = false;
    }
  }
</script>

<form onsubmit={submit} novalidate>
  <div class="fields">
    <div class="field">
      <label for="{uid}-pt">Nome em pt-BR</label>
      <input id="{uid}-pt" bind:value={pt} maxlength={GENRE_MAX} autocomplete="off" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${uid}-erro` : undefined} use:focusOnMount />
    </div>
    <div class="field">
      <label for="{uid}-en">Nome em en</label>
      <input id="{uid}-en" bind:value={en} maxlength={GENRE_MAX} autocomplete="off" lang="en" aria-invalid={error ? 'true' : undefined} />
    </div>
    {@render children?.()}
  </div>
  {#if error}<p id="{uid}-erro" class="alert" role="alert">{error}</p>{/if}
  <div class="actions">
    <Button type="submit" variant="primary" loading={busy}>{submitLabel}</Button>
    {#if oncancel}<Button type="button" variant="ghost" onclick={oncancel}>Cancelar</Button>{/if}
  </div>
</form>

<style>
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
  .field,
  .fields :global(.field) {
    flex: 1 1 200px;
    min-width: 0;
  }
  .fields :global(label) {
    display: block;
    margin-bottom: 6px;
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--muted);
  }
  .fields :global(input),
  .fields :global(select) {
    width: 100%;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  .fields :global(select) {
    padding-inline-end: 8px;
  }
  .fields :global(input[aria-invalid='true']) {
    border-color: var(--bad);
  }
  .alert {
    margin-top: 8px;
    color: var(--bad);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
</style>
