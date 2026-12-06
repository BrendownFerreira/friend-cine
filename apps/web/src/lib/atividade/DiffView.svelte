<script lang="ts">
  import { changedFields } from './activity-view';

  let { before, after }: { before: unknown; after: unknown } = $props();

  const names: Record<string, string> = {
    name: 'nome', originalName: 'nome original', year: 'ano', state: 'estado', filename: 'arquivo', overview: 'sinopse', kind: 'tipo', titleId: 'título', valor: 'valor',
    genres: 'gêneros', runtime: 'duração', tmdbId: 'código no TMDB', tmdbKind: 'tipo no TMDB', slot: 'versão', forced: 'forçada', isDefault: 'padrão', enabled: 'ligada',
    label: 'rótulo', language: 'idioma', airDate: 'estreia', number: 'número', role: 'papel', origin: 'origem', channels: 'canais', codec: 'codec', isOriginal: 'original',
    playableId: 'vídeo', seasonId: 'temporada', episodeId: 'episódio', error: 'erro', resource: 'recurso', progress: 'progresso',
  };
  const rows = $derived(changedFields(before, after));
  const show = (v: unknown) =>
    v === undefined || v === null ? 'nada' : typeof v === 'boolean' ? (v ? 'sim' : 'não') : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
</script>

{#if rows.length}
  <dl>
    {#each rows as r (r.field)}
      <dt>{names[r.field] ?? r.field}</dt>
      <dd class:none={r.before == null}><span class="tag">antes</span>{show(r.before)}</dd>
      <dd class="after" class:none={r.after == null}><span class="tag">depois</span>{show(r.after)}</dd>
    {/each}
  </dl>
{:else}
  <p class="muted">Nenhum campo mudou.</p>
{/if}

<style>
  dl {
    display: grid;
    grid-template-columns: max-content max-content max-content;
    gap: 6px 20px;
    margin: 0;
    font-size: var(--text-sm);
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
    text-decoration: line-through;
    text-decoration-color: color-mix(in srgb, var(--bad) 60%, transparent);
    color: var(--muted);
  }
  .tag {
    display: inline-block;
    margin-right: 8px;
    color: var(--muted);
    font-weight: 400;
    text-decoration: none;
    font-style: normal;
  }
  dd.after {
    color: var(--ok);
    text-decoration: none;
    font-weight: 600;
  }
  dd.none {
    font-style: italic;
    text-decoration: none;
  }
  .muted {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  @media (max-width: 520px) {
    dl {
      grid-template-columns: 1fr;
    }
    dt {
      grid-column: 1 / -1;
      margin-top: 4px;
    }
  }
</style>
