<script lang="ts">
  import type { AgeRating, AgeRatingSource } from '@friend-cine/shared';
  import { RATING_COLORS, ratingHint, ratingLabel } from './badges';

  // `decorative`: quem está em volta já diz a classificação ao leitor de tela (o card a põe no nome do link)
  type Props = { rating: AgeRating; source: AgeRatingSource | null; size?: 'md' | 'sm'; decorative?: boolean };
  let { rating, source, size = 'md', decorative = false }: Props = $props();

  const c = $derived(RATING_COLORS[rating]);
</script>

<span
  class="rating {size}"
  class:dark={rating === '18'}
  style:background={c.bg}
  style:color={c.fg}
  title={ratingHint(source) ?? undefined}
  role={decorative ? undefined : 'img'}
  aria-label={decorative ? undefined : ratingLabel(rating, source)}
  aria-hidden={decorative ? 'true' : undefined}>{rating}</span>

<style>
  .rating {
    display: inline-grid;
    place-items: center;
    flex: none;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    line-height: 1;
  }
  .md {
    width: 26px;
    height: 26px;
    border-radius: var(--radius);
    font-size: 0.875rem;
  }
  .sm {
    width: 22px;
    height: 22px;
    border-radius: var(--radius-xs);
    font-size: var(--text-xs);
  }
  /* o 18 é preto: o anel claro o separa do fundo escuro do app e de pôster escuro */
  .dark {
    box-shadow: inset 0 0 0 1.5px rgb(255 255 255 / 0.85);
  }
</style>
