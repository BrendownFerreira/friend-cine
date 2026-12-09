<script lang="ts">
  import { onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { clearNotice, notice } from './notice';

  // tempo de ler e alcançar o "Desfazer"; parado enquanto o mouse ou o foco estão no aviso.
  // O relógio não é estado: tirar o aviso do DOM dispara `focusout`, e mudar estado nessa hora é proibido.
  const HOLD_MS = 8000;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const arm = (id: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => get(notice)?.id === id && clearNotice(), HOLD_MS); // só o aviso que o armou
  };
  $effect(() => {
    const n = $notice;
    if (n) arm(n.id);
    return () => clearTimeout(timer);
  });
  // o aviso é da tela que o criou: o "Desfazer" de uma tela que já saiu não faz sentido
  onDestroy(clearNotice);

  function hold(node: HTMLElement) {
    const on = () => clearTimeout(timer);
    const off = () => {
      const n = get(notice);
      if (n) arm(n.id);
    };
    const events: [string, () => void][] = [['pointerenter', on], ['pointerleave', off], ['focusin', on], ['focusout', off]];
    for (const [name, fn] of events) node.addEventListener(name, fn);
    return { destroy: () => events.forEach(([name, fn]) => node.removeEventListener(name, fn)) };
  }
  function undo() {
    const n = get(notice);
    clearNotice();
    n?.undo?.();
    n?.afterUndo?.();
  }
</script>

<!-- a região existe sempre, para o leitor de tela anunciar o texto que entra -->
<div class="region" role="status">
  {#if $notice}
    {#key $notice.id}
      <div class="notice" use:hold>
        <span class="text">{$notice.text}</span>
        {#if $notice.undo}<button type="button" onclick={undo}>Desfazer</button>{/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  .region {
    position: fixed;
    inset: auto 0 calc(16px + var(--safe-bottom));
    z-index: var(--z-menu);
    display: grid;
    justify-items: center;
    padding-inline: var(--gutter-start) var(--gutter-end);
    pointer-events: none;
  }
  .notice {
    display: flex;
    align-items: center;
    gap: 4px 8px;
    max-width: min(100%, 460px);
    padding: 4px 4px 4px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--raised);
    box-shadow: var(--shadow-pop);
    pointer-events: auto;
    animation: rise 0.2s var(--ease);
  }
  .text {
    min-width: 0;
    padding-block: 8px;
    font-size: var(--text-ui);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  button {
    flex: none;
    min-height: var(--tap);
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--accent);
    font-weight: 700;
    cursor: pointer;
  }
  button:hover {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .notice {
      animation: none;
    }
  }
</style>
