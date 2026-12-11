<script lang="ts">
  import Pessoa from '../brand/reservas/Pessoa.svelte';

  // decorativa: o nome está sempre ao lado. Sem foto, ou com a foto quebrada, uma silhueta neutra
  type Props = { name: string; photoUrl: string | null; size: number };
  let { photoUrl, size }: Props = $props();

  let broken = $state(false);
  $effect(() => {
    void photoUrl;
    broken = false;
  });
</script>

<span class="photo" style:--size="{size}px" aria-hidden="true">
  {#if photoUrl && !broken}
    <img src={photoUrl} alt="" width={size} height={size} loading="lazy" decoding="async" onerror={() => (broken = true)} />
  {:else}
    <Pessoa />
  {/if}
</span>

<style>
  .photo {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--size);
    height: var(--size);
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--raised);
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 20%;
  }
</style>
