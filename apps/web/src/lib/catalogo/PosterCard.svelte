<script lang="ts">
  import type { AgeRating, AgeRatingSource } from '@friend-cine/shared';
  import { changes } from '../assistir/changes';
  import { readProgress, progressRatio } from '../assistir/progress';
  import WatchBar from '../assistir/WatchBar.svelte';
  import { ratingShort } from '../ui/badges';
  import { HoverPreview, releaseVideo } from '../ui/hover-preview.svelte';
  import RatingBadge from '../ui/RatingBadge.svelte';
  import TextBadge from '../ui/TextBadge.svelte';

  // `note`: linha curta sob o nome (o papel na coleção); `current`: é o título da página onde a prateleira está
  type Props = {
    href: string; name: string; posterUrl: string | null; previewUrl?: string | null; note?: string | null; current?: boolean;
    ageRating?: AgeRating | null; ageRatingSource?: AgeRatingSource | null; quality?: string | null;
  };
  let { href, name, posterUrl, previewUrl = null, note = null, current = false, ageRating = null, ageRatingSource = null, quality = null }: Props = $props();
  // os badges são só visuais: o leitor de tela ouve a mesma coisa, curta, no nome do link
  const extra = $derived([ageRating && ratingShort(ageRating, ageRatingSource), quality].filter(Boolean).join(', '));

  // onde parou, pelo registro do título (o card de coleção não tem); visto até o fim não mostra barra, como nos streamings
  const ratio = $derived.by(() => {
    void $changes;
    const id = /^\/titulo\/(\d+)$/.exec(href)?.[1];
    const p = id ? readProgress(Number(id)) : null;
    return p && !p.finished ? progressRatio(p) : null;
  });

  let broken = $state(false);
  const preview = new HoverPreview(() => previewUrl);
</script>

<!-- soltar depois de segurar para ver a prévia não abre o título -->
<a class="card" {href} aria-current={current ? 'page' : undefined} {...preview.handlers} onclick={(e) => preview.takeClick(e)}>
  <span class="poster">
    {#if posterUrl && !broken}
      <img src={posterUrl} alt="" loading="lazy" draggable="false" onerror={() => (broken = true)} />
    {:else}
      <span class="fallback" aria-hidden="true">{name}</span>
    {/if}
    {#if preview.previewing && previewUrl}
      <video class:on={preview.playing} src={previewUrl} muted loop autoplay playsinline disablepictureinpicture onplaying={() => (preview.playing = true)} use:releaseVideo></video>
    {/if}
    {#if ageRating || quality}
      <!-- cantos de baixo, longe do rosto; somem enquanto a prévia toca -->
      <span class="badges" class:off={preview.playing}>
        {#if ageRating}<RatingBadge rating={ageRating} source={ageRatingSource} size="sm" decorative />{/if}
        {#if quality}<span class="quality"><TextBadge variant="overlay" decorative>{quality}</TextBadge></span>{/if}
      </span>
    {/if}
    <WatchBar {ratio} />
  </span>
  <span class="name">{name}</span>
  {#if extra}<span class="visually-hidden">, {extra}</span>{/if}
  {#if ratio !== null}<span class="visually-hidden">, parou em {Math.round(ratio * 100)}%</span>{/if}
  {#if note}<span class="note" class:current>{note}</span>{/if}
</a>

<style>
  .card {
    position: relative;
    display: grid;
    gap: 8px;
    text-decoration: none;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
  }
  .poster {
    position: relative;
    display: block;
    container-type: inline-size;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    transition:
      transform 0.2s var(--ease),
      box-shadow 0.2s var(--ease);
  }
  .card:hover .poster,
  .card:focus-visible .poster {
    transform: scale(1.06);
    box-shadow: var(--shadow-float);
  }
  .card:focus-visible {
    outline: none;
  }
  .card:focus-visible .poster {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  img,
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  video {
    opacity: 0;
    transition: opacity 0.2s var(--ease);
  }
  video.on {
    opacity: 1;
  }
  .badges {
    position: absolute;
    inset: auto 6px 6px;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 4px;
    pointer-events: none;
    transition: opacity 0.2s var(--ease);
  }
  /* sem classificação, a qualidade continua no canto direito */
  .quality {
    display: flex;
    margin-left: auto;
  }
  .badges.off {
    opacity: 0;
  }
  /* cartaz estreito demais para os dois: fica a classificação */
  @container (max-width: 84px) {
    .quality {
      display: none;
    }
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 12px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
    text-align: center;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .name {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: var(--text-ui);
    font-weight: 600;
    line-height: 1.3;
  }
  .note {
    margin-top: -4px;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.25;
  }
  .note.current {
    color: var(--text);
    font-weight: 700;
  }
  .card[aria-current] .poster {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
  @media (max-width: 599px) {
    .card {
      gap: 6px;
    }
    .name {
      font-size: var(--text-sm);
      line-height: 1.25;
    }
    .fallback {
      padding: 6px;
      font-size: var(--text-sm);
    }
  }
  .card:hover .name,
  .card:focus-visible .name {
    color: var(--text);
  }
  @media (prefers-reduced-motion: reduce) {
    .card:hover .poster,
    .card:focus-visible .poster {
      transform: none;
    }
    .badges {
      transition: none;
    }
  }
</style>
