<script lang="ts">
  import { page } from '$app/state';
  import Button from '../lib/ui/Button.svelte';
  import EmptyState from '../lib/ui/EmptyState.svelte';
  import ErrorState from '../lib/ui/ErrorState.svelte';
</script>

<svelte:head><title>{page.status === 404 ? 'Página não encontrada' : 'Algo deu errado'} · Friend Cine</title></svelte:head>

<div class="page-top page-x">
  {#if page.status === 404}
    <EmptyState illustration="NaoEncontrado" icon="search" title="Página não encontrada" text="O endereço não existe ou o título foi removido.">
      <div class="exits">
        <Button variant="primary" href="/">Ir para o início</Button>
        <Button href="/catalogo">Abrir o catálogo</Button>
      </div>
    </EmptyState>
  {:else}
    <ErrorState title="Algo deu errado" hint="Tente de novo. Se continuar, volte ao início." message={page.error?.message ?? ''} onretry={() => location.reload()} />
  {/if}
</div>

<style>
  .exits {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 12px;
  }
</style>
