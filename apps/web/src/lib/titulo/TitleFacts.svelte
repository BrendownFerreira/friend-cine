<script lang="ts">
  import type { Title } from '@friend-cine/shared';
  import type { Snippet } from 'svelte';
  import { countryNames, formatReleaseDate, formatVotes, ratingSourceText, statusLabel } from './facts';

  // a frase de efeito abre, a sinopse (children) vem no meio e a ficha fecha; campo vazio não aparece
  type Props = { title: Pick<Title, 'tagline' | 'voteAverage' | 'voteCount' | 'releaseDate' | 'status' | 'countries' | 'ageRating' | 'ageRatingSource'>; children?: Snippet };
  let { title, children }: Props = $props();

  const votes = $derived(formatVotes(title.voteAverage, title.voteCount));
  const release = $derived(title.releaseDate && formatReleaseDate(title.releaseDate));
  const countries = $derived(countryNames(title.countries));
  const any = $derived(!!(votes || release || title.status || countries.length || (title.ageRating && title.ageRatingSource)));
</script>

{#if title.tagline}<p class="tagline">{title.tagline}</p>{/if}
{@render children?.()}
{#if any}
  <dl class="facts">
    {#if votes}
      <div><dt>Nota do público</dt><dd><span class="score">{votes.score}</span> <span class="sub">{votes.votes}</span></dd></div>
    {/if}
    {#if release}<div><dt>Estreia</dt><dd>{release}</dd></div>{/if}
    {#if title.status}<div><dt>Situação</dt><dd>{statusLabel(title.status)}</dd></div>{/if}
    {#if countries.length}<div><dt>{countries.length === 1 ? 'País de origem' : 'Países de origem'}</dt><dd>{countries.join(', ')}</dd></div>{/if}
    {#if title.ageRating && title.ageRatingSource}<div><dt>Origem da classificação</dt><dd>{ratingSourceText(title.ageRatingSource)}</dd></div>{/if}
  </dl>
{/if}

<style>
  .tagline {
    max-width: 52ch;
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: -0.01em;
    text-wrap: balance;
    text-shadow: 0 1px 12px rgb(0 0 0 / 0.6);
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 12px 28px;
    margin: 0;
  }
  .facts div {
    display: grid;
    gap: 2px;
  }
  dt {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  dd {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 600;
    text-shadow: 0 1px 12px rgb(0 0 0 / 0.6);
  }
  .score {
    font-variant-numeric: tabular-nums;
  }
  .sub {
    color: var(--muted);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
</style>
