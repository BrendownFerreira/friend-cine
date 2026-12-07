<script lang="ts">
  import type { Snippet } from 'svelte';

  // Linha de lista dos três eixos: o conteúdo à esquerda, as ações à direita (embaixo no celular).
  // Em edição, o formulário ocupa a linha inteira e as ações somem.
  type Props = { depth?: number; editing?: boolean; children: Snippet; actions?: Snippet };
  let { depth = 0, editing = false, children, actions }: Props = $props();
</script>

<li class="row" class:editing style:--depth={depth}>
  <div class="main">{@render children()}</div>
  {#if actions && !editing}<div class="actions">{@render actions()}</div>{/if}
</li>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 8px 0 8px calc(var(--depth) * 24px);
    border-bottom: 1px solid var(--line);
  }
  .row.editing {
    display: block;
    padding-block: 16px;
    background: var(--surface);
    padding-inline: 12px;
    margin-inline-start: calc(var(--depth) * 24px);
    border-radius: var(--radius);
  }
  .main {
    flex: 1 1 240px;
    min-width: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .actions :global(.btn) {
    padding-inline: 14px;
  }
  .actions :global(.danger:hover:not(:disabled)) {
    color: var(--bad);
  }
  @media (max-width: 599px) {
    .actions {
      margin-inline-start: -14px; /* o texto do primeiro botão alinha com o nome */
    }
    .row {
      padding-left: calc(var(--depth) * 16px);
    }
    .row.editing {
      margin-inline-start: calc(var(--depth) * 16px);
    }
  }
</style>
