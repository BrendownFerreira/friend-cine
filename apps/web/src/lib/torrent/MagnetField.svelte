<script lang="ts">
  import { MAGNET_MAX } from '@friend-cine/shared';
  import { onMount } from 'svelte';
  import Button from '../ui/Button.svelte';

  // Campo do link magnético. `onadd` devolve a mensagem de erro do servidor, ou nulo quando deu certo (o campo então fecha).
  type Props = { onadd: (magnet: string) => Promise<string | null>; onclose: () => void };
  let { onadd, onclose }: Props = $props();

  const uid = $props.id();
  let input: HTMLInputElement | undefined = $state();
  let value = $state('');
  let error = $state('');
  let busy = $state(false);

  onMount(() => input?.focus());

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    const problem = await onadd(value.trim());
    busy = false;
    if (problem === null) return onclose();
    error = problem;
    // o botão desabilitado pelo pedido tirou o foco do campo: volta para quem digitou, se ele ficou sem lugar
    if (document.activeElement === document.body) input?.focus({ preventScroll: true });
  }
</script>

<form class="magnet" onsubmit={submit}>
  <label for="{uid}-in">Link magnético</label>
  <!-- Esc em qualquer controle da linha fecha o campo -->
  <div class="line" role="presentation" onkeydown={(e) => e.key === 'Escape' && onclose()}>
    <input
      id="{uid}-in"
      bind:this={input}
      bind:value
      type="text"
      required
      maxlength={MAGNET_MAX}
      autocomplete="off"
      spellcheck="false"
      placeholder="magnet:?xt=urn:btih:…"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? `${uid}-err` : undefined}
    />
    <Button type="submit" variant="primary" loading={busy}>Adicionar</Button>
    <Button type="button" variant="ghost" onclick={onclose}>Fechar</Button>
  </div>
  {#if error}<p id="{uid}-err" class="err" role="alert">{error}</p>{/if}
</form>

<style>
  .magnet {
    display: grid;
    gap: 8px;
    width: 100%;
    text-align: left;
  }
  label {
    font-weight: 700;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  input {
    flex: 1 1 240px;
    min-width: 0;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
    color: var(--text);
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .err {
    color: var(--bad);
  }
</style>
