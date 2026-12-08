<script lang="ts">
  import type { EpisodeListItem, OpenSuggestion, Season, TitleListItem } from '@friend-cine/shared';
  import { SvelteMap } from 'svelte/reactivity';
  import { ApiClientError, apiCall } from '../api';
  import SeasonPicker from '../titulo/SeasonPicker.svelte';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { episodeChoice, nextNotice, playableChoice, type UpNextData } from './up-next';

  type Props = {
    data: UpNextData | null;
    suggestions: OpenSuggestion[];
    canStart: boolean;
    currentPlayableId: number;
    onpick: (playableId: number) => void;
  };
  let { data, suggestions, canStart, currentPlayableId, onpick }: Props = $props();

  const SEARCH_DELAY_MS = 300;
  const SEARCH_SIZE = 8;
  const verb = $derived(canStart ? 'Começar' : 'Sugerir');

  let query = $state('');
  let results = $state<TitleListItem[] | null>(null);
  let searching = $state(false);
  let searchError = $state('');
  let search = $state<HTMLInputElement>();
  let root = $state<HTMLElement>();

  let sent = $state(false); // quem não controla: o pedido foi para o chat
  let busy = $state<number | null>(null); // título cujo vídeo está sendo buscado
  const reasons = new SvelteMap<number, string>(); // por título: por que não dá para pôr agora

  type Browse = { title: TitleListItem; seasons: Season[]; seasonId: number | null; episodes: EpisodeListItem[]; loading: boolean; error: string };
  let browse = $state<Browse | null>(null);

  const failure = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.message : fallback);

  function pick(playableId: number) {
    onpick(playableId);
    sent = !canStart;
  }

  async function pickTitle(t: TitleListItem) {
    busy = t.id;
    try {
      const choice = playableChoice(await apiCall('getTitle', { params: { id: t.id } }));
      if ('reason' in choice) reasons.set(t.id, choice.reason);
      else pick(choice.playableId);
    } catch (e) {
      reasons.set(t.id, failure(e, 'Não foi possível abrir este título'));
    } finally {
      busy = null;
    }
  }

  async function loadEpisodes(seasonId: number) {
    if (!browse) return;
    const b = browse;
    b.seasonId = seasonId;
    b.loading = true;
    b.error = '';
    try {
      const r = await apiCall('listEpisodes', { params: { id: seasonId }, query: { pageSize: 200 } });
      if (browse === b && b.seasonId === seasonId) b.episodes = r.items;
    } catch (e) {
      if (browse === b) b.error = failure(e, 'Não foi possível carregar os episódios');
    } finally {
      if (browse === b) b.loading = false;
    }
  }

  async function showEpisodes(t: TitleListItem) {
    const b: Browse = $state({ title: t, seasons: [], seasonId: null, episodes: [], loading: true, error: '' });
    browse = b;
    try {
      b.seasons = (await apiCall('listSeasons', { params: { id: t.id }, query: { pageSize: 200 } })).items;
      if (b.seasons[0]) await loadEpisodes(b.seasons[0].id);
      else b.loading = false;
    } catch (e) {
      b.error = failure(e, 'Não foi possível carregar as temporadas');
      b.loading = false;
    }
  }

  export function openTitle(t: TitleListItem) {
    if (t.kind === 'series') void showEpisodes(t);
    else void pickTitle(t);
  }
  export function focusSearch() {
    browse = null;
    search?.scrollIntoView({ block: 'center' });
    search?.focus();
  }

  // a busca espera a pessoa parar de digitar; a resposta velha não sobrepõe a nova
  let searchSeq = 0;
  $effect(() => {
    const q = query.trim();
    const mine = ++searchSeq;
    if (!q) {
      results = null;
      searching = false;
      searchError = '';
      return;
    }
    searching = true;
    const timer = setTimeout(async () => {
      try {
        const r = await apiCall('listTitles', { query: { q, pageSize: SEARCH_SIZE } });
        if (mine !== searchSeq) return;
        results = r.items;
        searchError = '';
      } catch (e) {
        if (mine === searchSeq) searchError = failure(e, 'Não foi possível buscar agora');
      } finally {
        if (mine === searchSeq) searching = false;
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  });

  const notice = $derived(data ? nextNotice(data.next) : null);
  const open = $derived(suggestions.filter((s) => s.playableId !== currentPlayableId));
</script>

{#snippet poster(url: string | null)}
  <span class="poster" aria-hidden="true">
    {#if url}<img src={url} alt="" loading="lazy" draggable="false" />{:else}<Icon name="play" size={20} />{/if}
  </span>
{/snippet}

{#snippet titleRow(t: TitleListItem)}
  <li class="row">
    {@render poster(t.posterUrl)}
    <span class="info">
      <b>{t.name}</b>
      <span class="sub">{reasons.get(t.id) ?? [t.year, t.kind === 'series' ? 'Série' : null].filter(Boolean).join(', ')}</span>
    </span>
    {#if t.kind === 'series'}
      <Button aria-label={`Ver episódios de ${t.name}`} onclick={() => showEpisodes(t)}>Ver episódios</Button>
    {:else}
      <Button loading={busy === t.id} disabled={reasons.has(t.id)} aria-label={`${verb} ${t.name}`} onclick={() => pickTitle(t)}>{verb}</Button>
    {/if}
  </li>
{/snippet}

{#snippet titleList(items: TitleListItem[])}
  <ul class="list">
    {#each items as t (t.id)}{@render titleRow(t)}{/each}
  </ul>
{/snippet}

<div class="up" bind:this={root}>
  <p class="sent" role="status">{sent ? 'Sugestão enviada ao chat' : ''}</p>

  {#if browse}
    {@const b = browse}
    <div class="scroll">
      <div class="back">
        <Button variant="ghost" icon="chevron-left" onclick={() => (browse = null)}>Voltar</Button>
        <h3>{b.title.name}</h3>
      </div>
      {#if b.seasons.length > 1 && b.seasonId !== null}
        <SeasonPicker seasons={b.seasons} selected={b.seasonId} onselect={loadEpisodes} />
      {/if}
      {#if b.error}
        <p class="bad" role="alert">{b.error}</p>
      {:else if b.loading}
        <div class="wait"><Spinner label="Carregando episódios" /></div>
      {:else if !b.episodes.length}
        <p class="none">Esta temporada ainda não tem episódios.</p>
      {:else}
        <ul class="list">
          {#each b.episodes as ep (ep.id)}
            {@const choice = episodeChoice(ep)}
            <li class="row">
              <span class="num" aria-hidden="true">{ep.number}</span>
              <span class="info">
                <b>{ep.name ?? `Episódio ${ep.number}`}</b>
                {#if 'reason' in choice}
                  <span class="sub">{choice.reason}</span>
                {:else if choice.playableId === currentPlayableId}
                  <span class="sub">Assistindo agora</span>
                {/if}
              </span>
              {#if 'playableId' in choice && choice.playableId !== currentPlayableId}
                <Button aria-label={`${verb} o episódio ${ep.number}`} onclick={() => pick(choice.playableId)}>{verb}</Button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <div class="scroll">
      {#if data?.next}
        {@const n = data.next}
        <section aria-labelledby="us-next">
          <h3 id="us-next">Próximo episódio</h3>
          <ul class="list">
            <li class="row">
              <span class="info">
                <b>{n.label}{n.name ? `, ${n.name}` : ''}</b>
                {#if notice}<span class="sub">{notice}</span>{/if}
              </span>
              {#if n.ready && n.playableId !== null}
                {@const id = n.playableId}
                <Button variant={canStart ? 'primary' : 'secondary'} icon="play" onclick={() => pick(id)}>{verb}</Button>
              {/if}
            </li>
          </ul>
        </section>
      {/if}

      {#if open.length}
        <section aria-labelledby="us-sug">
          <h3 id="us-sug">Sugestões</h3>
          <ul class="list">
            {#each open as s (s.playableId)}
              <li class="row">
                {@render poster(s.posterUrl)}
                <span class="info">
                  <b>{s.titleName}{s.episodeLabel ? `, ${s.episodeLabel}` : ''}</b>
                  <span class="sub">Sugerido por {s.nickname}</span>
                </span>
                {#if canStart}<Button aria-label={`Começar ${s.titleName}${s.episodeLabel ? `, ${s.episodeLabel}` : ''}`} onclick={() => pick(s.playableId)}>Começar</Button>{/if}
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if data?.sequel}
        <section aria-labelledby="us-seq">
          <h3 id="us-seq">Continua em</h3>
          {@render titleList([data.sequel])}
        </section>
      {/if}
      {#if data?.others.length}
        <section aria-labelledby="us-col">
          <h3 id="us-col">Da coleção</h3>
          {@render titleList(data.others)}
        </section>
      {/if}
      {#if data?.similar.length}
        <section aria-labelledby="us-sim">
          <h3 id="us-sim">Parecidos</h3>
          {@render titleList(data.similar)}
        </section>
      {/if}

      <section>
        <h3 id="us-find"><label for="us-q">Procurar no catálogo</label></h3>
        <input id="us-q" type="search" bind:this={search} bind:value={query} placeholder="Nome do filme ou da série" autocomplete="off" enterkeyhint="search" />
        {#if searchError}
          <p class="bad" role="alert">{searchError}</p>
        {:else if searching}
          <div class="wait"><Spinner label="Buscando" /></div>
        {:else if results && !results.length}
          <p class="none">Nada com esse nome no catálogo.</p>
        {:else if results}
          {@render titleList(results)}
        {/if}
      </section>
    </div>
  {/if}
</div>

<style>
  .up {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .scroll {
    display: grid;
    align-content: start;
    gap: 20px;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .sent {
    margin: 0 0 12px;
    color: var(--ok);
    font-size: var(--text-sm);
  }
  .sent:empty {
    display: none;
  }
  h3 {
    margin: 0 0 8px;
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 600;
  }
  .list {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border-radius: 10px;
    background: var(--raised);
  }
  .poster {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: 4px;
    background: var(--surface);
    color: var(--muted);
  }
  .poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .num {
    flex: none;
    min-width: 2ch;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .info {
    display: grid;
    flex: 1;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .sub {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .row :global(.btn) {
    flex: none;
    padding: 0 14px;
  }
  .back {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .back h3 {
    margin: 0;
    color: var(--text);
    overflow-wrap: anywhere;
  }
  input {
    width: 100%;
    min-height: var(--tap);
    margin-bottom: 8px;
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
    color: var(--text);
  }
  .wait {
    display: grid;
    place-items: center;
    padding: 16px;
  }
  .none {
    margin: 0;
    color: var(--muted);
  }
  .bad {
    margin: 0;
    color: var(--bad);
  }
</style>
