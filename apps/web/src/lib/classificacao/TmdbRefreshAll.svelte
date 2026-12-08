<script lang="ts">
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import { refreshAll, type RefreshProgress } from './tmdb-refresh-all';

  let controller = $state<AbortController | null>(null);
  let progress = $state<RefreshProgress | null>(null);
  let text = $state('');
  let error = $state('');

  const titles = (n: number) => `${n} ${n === 1 ? 'título' : 'títulos'}`;
  const failures = (n: number) => (n ? `, ${n} ${n === 1 ? 'falhou' : 'falharam'}` : '');

  // sair da tela no meio interrompe: nada roda sem ninguém olhando
  $effect(() => () => controller?.abort());

  // um botão só, que vira "Interromper": o foco fica nele do começo ao fim
  async function toggle() {
    if (controller) return controller.abort();
    const c = (controller = new AbortController());
    progress = null;
    error = '';
    text = 'Lendo a lista de títulos…';
    try {
      const r = await refreshAll({
        list: (page, pageSize) => apiCall('listTitles', { query: { page, pageSize } }),
        refresh: (id) => apiCall('refreshTitleTmdb', { params: { id } }),
        wait: (ms) =>
          new Promise((done) => {
            const t = setTimeout(done, ms);
            c.signal.addEventListener('abort', () => (clearTimeout(t), done()), { once: true });
          }),
        signal: c.signal,
        onprogress: (p) => {
          progress = { ...p };
          text = `Atualizando ${p.done} de ${p.total}${failures(p.failed)}`;
        },
      });
      text =
        r.total === 0 ? 'Nenhum título com vínculo no TMDB.'
        : r.stopped ? `Interrompido: ${r.done - r.failed} de ${r.total} atualizados${failures(r.failed)}.`
        : `${titles(r.done - r.failed)} ${r.done - r.failed === 1 ? 'atualizado' : 'atualizados'}${failures(r.failed)}.`;
    } catch (e) {
      text = '';
      error = `Não foi possível ler a lista de títulos: ${e instanceof ApiClientError ? e.message : 'algo deu errado'}. Tente de novo.`;
    } finally {
      controller = null;
    }
  }
</script>

<section class="box" aria-labelledby="tmdb-todos">
  <div class="copy">
    <h2 id="tmdb-todos">Dados do TMDB</h2>
    <p>Relê classificação indicativa, nota, frase, situação, estreia e países de todos os títulos com vínculo no TMDB, um por vez. O que foi escolhido à mão fica como está.</p>
  </div>
  <div class="act">
    <Button icon={controller ? 'close' : 'refresh'} onclick={toggle}>{controller ? 'Interromper' : 'Atualizar dados do TMDB de todos'}</Button>
    {#if progress && progress.total > 0}
      <progress max={progress.total} value={progress.done} aria-hidden="true"></progress>
    {/if}
    <p class="status" role="status" aria-live="polite">{text}</p>
  </div>
  {#if error}<p class="err" role="alert">{error}</p>{/if}
</section>

<style>
  .box {
    display: grid;
    gap: 14px;
    max-width: 72ch;
    margin-bottom: 28px;
    padding: 20px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .copy {
    display: grid;
    gap: 4px;
  }
  h2 {
    font-size: var(--text-lg);
  }
  .copy p {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .act {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 16px;
  }
  progress {
    width: min(220px, 100%);
    height: 6px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--raised);
    accent-color: var(--accent);
    overflow: hidden;
  }
  progress::-webkit-progress-bar {
    background: var(--raised);
  }
  progress::-webkit-progress-value {
    background: var(--accent);
  }
  progress::-moz-progress-bar {
    background: var(--accent);
  }
  .status {
    font-variant-numeric: tabular-nums;
  }
  .err {
    color: var(--bad);
  }
</style>
