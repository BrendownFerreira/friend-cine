<script lang="ts">
  import { page } from '$app/state';
  import Button from '../../../lib/ui/Button.svelte';
  import EmptyState from '../../../lib/ui/EmptyState.svelte';
</script>

<svelte:head><title>Em construção | Administração | Friend Cine</title></svelte:head>

<h1 class="visually-hidden">Em construção</h1>
<EmptyState illustration="EmConstrucao" icon="gear" title="Esta tela ainda está em construção" text={`O endereço ${page.url.pathname} já é o definitivo, mas a tela ainda não foi migrada para a administração.`}>
  <Button href="/admin" variant="primary">Voltar ao painel</Button>
</EmptyState>
