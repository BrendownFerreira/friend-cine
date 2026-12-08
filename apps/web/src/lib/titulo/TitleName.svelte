<script lang="ts">
  // Conteúdo do título da página ou do destaque: o logo com o nome como texto alternativo, ou o nome em texto
  // quando não há logo ou ele não carrega. Quem usa põe dentro do h1/h2 e limita o tamanho por --logo-w e --logo-h.
  type Props = { name: string; logoUrl: string | null };
  let { name, logoUrl }: Props = $props();

  let broken = $state(false);
  $effect(() => {
    void logoUrl;
    broken = false;
  });
</script>

{#if logoUrl && !broken}
  <img src={logoUrl} alt={name} onerror={() => (broken = true)} />
{:else}
  {name}
{/if}

<style>
  img {
    width: auto;
    max-width: min(100%, var(--logo-w, 420px));
    max-height: var(--logo-h, 120px);
    object-fit: contain;
    object-position: left center;
    filter: drop-shadow(0 2px 12px rgb(0 0 0 / 0.6));
  }
</style>
