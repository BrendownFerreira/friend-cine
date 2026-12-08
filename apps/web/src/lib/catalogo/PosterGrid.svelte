<script lang="ts">
  import type { TitleListItem } from '@friend-cine/shared';
  import PosterCard from './PosterCard.svelte';
  import Skeleton from '../ui/Skeleton.svelte';

  type Props = { items: TitleListItem[]; loading?: boolean; hasMore?: boolean; onmore?: () => void };
  let { items, loading = false, hasMore = false, onmore }: Props = $props();

  let sentinel: HTMLElement | undefined = $state();
  // refaz o observador a cada página: se o fim ainda estiver à vista, ele dispara de novo
  $effect(() => {
    void items.length;
    if (!sentinel || !hasMore || loading) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onmore?.(), { rootMargin: '600px 0px' });
    io.observe(sentinel);
    return () => io.disconnect();
  });
</script>

<ul class="grid">
  {#each items as t (t.id)}
    <li><PosterCard href={`/titulo/${t.id}`} name={t.name} posterUrl={t.posterUrl} previewUrl={t.previewUrl} ageRating={t.ageRating} ageRatingSource={t.ageRatingSource} quality={t.quality} /></li>
  {/each}
  {#if loading}
    {#each { length: items.length ? 6 : 12 }, i (i)}
      <li class="sk" aria-hidden="true"><Skeleton height="100%" /></li>
    {/each}
  {/if}
</ul>
<div bind:this={sentinel} class="sentinel" aria-hidden="true"></div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(clamp(140px, 11vw, 190px), 1fr));
    gap: 24px 12px;
    margin: 0;
    padding: 12px 0 0;
    list-style: none;
  }
  .sk {
    aspect-ratio: 2 / 3;
  }
  .sentinel {
    height: 1px;
  }
  @media (max-width: 599px) {
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px 8px;
    }
  }
  @media (min-width: 720px) {
    .grid {
      gap: 32px 16px;
    }
  }
</style>
