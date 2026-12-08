<script lang="ts">
  import type { TitleDetail } from '@friend-cine/shared';
  import RatingBadge from '../ui/RatingBadge.svelte';
  import TextBadge from '../ui/TextBadge.svelte';

  // ao lado do badge de formato, na mesma linha de metadados: classificação, qualidade e áudio, cada um só se houver
  type Props = { title: Pick<TitleDetail, 'ageRating' | 'ageRatingSource' | 'quality' | 'audio'> };
  let { title }: Props = $props();
  const { dubbed, subtitled, surround } = $derived(title.audio);
</script>

{#if title.ageRating || title.quality || dubbed || subtitled || surround}
  <span class="badges">
    {#if title.ageRating}<RatingBadge rating={title.ageRating} source={title.ageRatingSource} />{/if}
    {#if title.quality}<TextBadge>{title.quality}</TextBadge>{/if}
    {#if dubbed}<TextBadge>Dublado</TextBadge>{/if}
    {#if subtitled}<TextBadge>Legendado</TextBadge>{/if}
    {#if surround}<TextBadge title="Som 5.1"><span class="visually-hidden">Som </span>5.1</TextBadge>{/if}
  </span>
{/if}

<style>
  .badges {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
</style>
