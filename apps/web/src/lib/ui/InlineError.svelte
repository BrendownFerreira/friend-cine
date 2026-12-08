<script lang="ts">
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  /** Erro de carga dentro de uma seção (a página continua): o que falhou, o detalhe do servidor em segundo plano e Tentar de novo. */
  type Props = { title: string; detail?: string; onretry?: () => void };
  let { title, detail = '', onretry }: Props = $props();
</script>

<div class="inline-error" role="alert">
  <Icon name="alert" size={22} />
  <p>
    <strong>{title}</strong>
    {#if detail && detail !== title}<span class="detail">{detail}</span>{/if}
  </p>
  {#if onretry}<Button variant="ghost" icon="refresh" onclick={onretry}>Tentar de novo</Button>{/if}
</div>

<style>
  .inline-error {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px 12px;
    padding: 8px 8px 8px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
  }
  .inline-error > :global(svg) {
    color: var(--bad);
  }
  p {
    display: grid;
    gap: 2px;
  }
  strong {
    font-weight: 600;
  }
  .detail {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  /* no celular o botão desce para baixo do texto, alinhado a ele (o ghost tem 20 px de respiro interno) */
  @media (max-width: 719.98px) {
    .inline-error {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .inline-error :global(.btn) {
      grid-column: 2;
      justify-self: start;
      margin-left: -20px;
    }
  }
</style>
