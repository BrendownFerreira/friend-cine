<script lang="ts" module>
  import type { z } from 'zod';
  import type { routes } from '@friend-cine/shared';

  export type TmdbDetails = z.infer<typeof routes.tmdbDetails.response>;
</script>

<script lang="ts">
  import type { TitleKind, TmdbKind } from '@friend-cine/shared';
  import { untrack } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  const tmdbDetails = (kind: TmdbKind, id: number) => apiCall('tmdbDetails', { params: { kind, id } });

  // Busca no TMDB fora do <form> de metadados: Enter aqui busca e nunca salva o título.
  type Props = { initialQuery: string; kind: TitleKind; onpick: (d: TmdbDetails) => void };
  let { initialQuery, kind, onpick }: Props = $props();

  type Result = Awaited<ReturnType<typeof search>>['items'][number];
  const search = (q: string, k?: TmdbKind) => apiCall('tmdbSearch', { query: { q, kind: k } });
  const kindWords: Record<TmdbKind, string> = { movie: 'Filme', tv: 'Série' };

  let q = $state(untrack(() => initialQuery));
  let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let results = $state<Result[]>([]);
  let error = $state('');
  let picking = $state<number | null>(null);
  let pickError = $state('');
  let seq = 0;

  async function run() {
    const text = q.trim();
    if (!text || status === 'loading') return;
    const mine = ++seq;
    status = 'loading';
    error = '';
    try {
      const r = await search(text, kind === 'movie' ? 'movie' : kind === 'series' ? 'tv' : undefined);
      if (mine !== seq) return;
      results = r.items;
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      error = e instanceof ApiClientError ? e.message : 'Não foi possível buscar no TMDB.';
      status = 'error';
    }
  }
  async function pick(r: Result) {
    if (picking !== null) return;
    picking = r.tmdbId;
    pickError = '';
    try {
      onpick(await tmdbDetails(r.tmdbKind, r.tmdbId));
      status = 'idle';
      results = [];
    } catch (e) {
      pickError = e instanceof ApiClientError ? e.message : 'Não foi possível carregar os detalhes.';
    } finally {
      picking = null;
    }
  }
</script>

<div class="tmdb">
  <label for="tmdb-q">Buscar no TMDB</label>
  <div class="bar">
    <input id="tmdb-q" type="search" bind:value={q} maxlength="120" autocomplete="off" placeholder="Nome do filme ou da série" onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), run())} />
    <Button type="button" icon="search" loading={status === 'loading'} onclick={run}>Buscar</Button>
  </div>

  <div class="out" aria-live="polite">
    {#if status === 'error'}
      <p class="err" role="alert">{error}</p>
    {:else if status === 'ready' && results.length === 0}
      <p class="muted">Nada encontrado no TMDB para “{q.trim()}”. Tente outro nome.</p>
    {/if}
  </div>
  {#if status === 'ready' && results.length > 0}
    <div class="results">
      <div class="top">
        <p class="muted">{results.length === 1 ? '1 resultado' : `${results.length} resultados`}. Escolha um para preencher o formulário.</p>
        <Button type="button" variant="ghost" icon="close" aria-label="Fechar resultados" onclick={() => ((status = 'idle'), (results = []))}>Fechar</Button>
      </div>
      <ul>
        {#each results as r (r.tmdbId)}
          <li>
            <button type="button" aria-busy={picking === r.tmdbId || undefined} onclick={() => pick(r)}>
              <!-- a API só devolve o caminho da imagem do TMDB, sem URL nossa: o cliente não monta URL, então o pôster é um quadro com a inicial -->
              <span class="poster" aria-hidden="true">{r.name.trim()[0]?.toLocaleUpperCase('pt-BR') ?? '?'}</span>
              <span class="text">
                <span class="name">{r.name}</span>
                <span class="sub">{[kindWords[r.tmdbKind], r.year].filter(Boolean).join(', ')}{r.originalName && r.originalName !== r.name ? `, ${r.originalName}` : ''}</span>
                {#if r.overview}<span class="ov">{r.overview}</span>{/if}
              </span>
              {#if picking === r.tmdbId}<span class="pick">Carregando…</span>{:else}<span class="pick"><Icon name="check" size={16} />Usar</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if pickError}<p class="err" role="alert">{pickError}</p>{/if}
    </div>
  {/if}
</div>

<style>
  .tmdb {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  label {
    font-weight: 600;
  }
  .bar {
    display: flex;
    gap: 8px;
  }
  input {
    flex: 1;
    min-width: 0;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
  }
  input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .out:empty {
    display: none;
  }
  .muted {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .err {
    color: var(--bad);
    font-size: var(--text-ui);
  }
  .results {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li button {
    display: grid;
    grid-template-columns: 44px 1fr auto;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 72px;
    padding: 8px 12px 8px 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    text-align: left;
    cursor: pointer;
  }
  li button:hover {
    border-color: var(--muted);
  }
  .poster {
    display: grid;
    place-items: center;
    aspect-ratio: 2 / 3;
    border-radius: var(--radius-xs);
    background: linear-gradient(160deg, var(--surface), var(--bg));
    color: var(--muted);
    font-weight: 800;
  }
  .text {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .name {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .sub {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .ov {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--text);
    font-weight: 700;
  }
</style>
