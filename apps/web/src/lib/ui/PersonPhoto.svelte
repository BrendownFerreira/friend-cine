<script lang="ts">
  import { initials } from './format';

  // decorativa: o nome está sempre ao lado. Sem foto, ou com a foto quebrada, as iniciais num círculo
  type Props = { name: string; photoUrl: string | null; size: number };
  let { name, photoUrl, size }: Props = $props();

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
    {initials(name)}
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
    color: var(--muted);
    font-size: calc(var(--size) * 0.34);
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 20%;
  }
</style>
