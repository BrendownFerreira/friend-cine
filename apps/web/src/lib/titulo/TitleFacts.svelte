<script lang="ts">
  import type { TitleDetail } from '@friend-cine/shared';
  import type { Snippet } from 'svelte';
  import { personHref } from '../catalogo/filters';
  import { countryNames, formatReleaseDate, formatVotes, joinNames, listSep, ratingSourceText, statusLabel } from './facts';

  // a frase de efeito abre, a sinopse (children) vem no meio e a ficha fecha; campo vazio não aparece
  type Props = {
    title: Pick<TitleDetail, 'tagline' | 'voteAverage' | 'voteCount' | 'releaseDate' | 'status' | 'countries' | 'ageRating' | 'ageRatingSource' | 'credits' | 'companies'>;
    children?: Snippet;
  };
  let { title, children }: Props = $props();

  const votes = $derived(formatVotes(title.voteAverage, title.voteCount));
  const release = $derived(title.releaseDate && formatReleaseDate(title.releaseDate));
  const countries = $derived(countryNames(title.countries));
  // direção no filme, criação na série (o TMDB só dá um dos dois; vindo os dois, aparecem os dois)
  const people = $derived(
    [
      { label: 'Direção', list: title.credits.directors },
      { label: 'Criação', list: title.credits.creators },
    ].filter((x) => x.list.length),
  );
  const studios = $derived(joinNames(title.companies.studios.map((c) => c.name)));
  const networks = $derived(joinNames(title.companies.networks.map((c) => c.name)));
  const any = $derived(!!(people.length || votes || release || title.status || countries.length || studios || networks || (title.ageRating && title.ageRatingSource)));
</script>

{#if title.tagline}<p class="tagline">{title.tagline}</p>{/if}
{@render children?.()}
{#if any}
  <dl class="facts">
    {#each people as group (group.label)}
      <div>
        <dt>{group.label}</dt>
        <dd>{#each group.list as p, i (p.id)}<a href={personHref(p.id)}>{p.name}</a>{listSep(i, group.list.length)}{/each}</dd>
      </div>
    {/each}
    {#if votes}
      <div><dt>Nota do público</dt><dd><span class="score">{votes.score}</span> <span class="sub">{votes.votes}</span></dd></div>
    {/if}
    {#if release}<div><dt>Estreia</dt><dd>{release}</dd></div>{/if}
    {#if title.status}<div><dt>Situação</dt><dd>{statusLabel(title.status)}</dd></div>{/if}
    {#if countries.length}<div><dt>{countries.length === 1 ? 'País de origem' : 'Países de origem'}</dt><dd>{countries.join(', ')}</dd></div>{/if}
    {#if studios}<div><dt>Produção</dt><dd>{studios}</dd></div>{/if}
    {#if networks}<div><dt>Exibição original</dt><dd>{networks}</dd></div>{/if}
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
    font-size: var(--text-ui);
    font-weight: 600;
    text-shadow: 0 1px 12px rgb(0 0 0 / 0.6);
  }
  /* nome em linha: a área de toque cresce para os lados de cima e de baixo sem mexer na linha */
  dd a {
    display: inline-block;
    padding: calc((var(--tap) - 1lh) / 2) 0;
    margin: calc((var(--tap) - 1lh) / -2) 0;
    color: inherit;
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--text) 40%, transparent);
    text-underline-offset: 4px;
  }
  dd a:hover {
    text-decoration-color: currentColor;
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
