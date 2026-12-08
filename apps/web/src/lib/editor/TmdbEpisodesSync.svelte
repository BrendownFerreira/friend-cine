<script lang="ts">
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import Section from './Section.svelte';
  import { syncResultText } from './tmdb-sync';

  // `onsynced` relê temporadas e episódios na tela; se ele falha, a sincronização já valeu
  type Props = { titleId: number; onsynced: () => Promise<void> };
  let { titleId, onsynced }: Props = $props();

  const message = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado');
  let running = $state(false);
  let result = $state('');
  let error = $state('');

  async function sync() {
    // sem `disabled`: controle desabilitado perde o foco; a guarda barra o segundo clique
    if (running) return;
    running = true;
    result = error = '';
    try {
      const done = await apiCall('syncTitleTmdb', { params: { id: titleId } });
      try {
        await onsynced();
      } catch (e) {
        error = `Atualizado, mas a lista na tela não foi relida: ${message(e)}`;
      }
      result = syncResultText(done); // só depois da releitura: o aviso diz que a tela já está em dia
    } catch (e) {
      error = message(e);
    } finally {
      running = false;
    }
  }
</script>

<Section title="Temporadas e episódios do TMDB" hint="Troca nomes, sinopses e imagens dos episódios pelos do TMDB, inclusive o que foi escrito à mão. O que o TMDB não tem fica como está.">
  <div class="act">
    <Button type="button" aria-busy={running ? 'true' : undefined} onclick={sync}>
      {#if running}<Spinner size={18} />Atualizando…{:else}Atualizar pelo TMDB{/if}
    </Button>
    <p class="ok" role="status">{result}</p>
  </div>
  {#if error}<p class="err" role="alert">{error}</p>{/if}
</Section>

<style>
  .act {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .ok {
    color: var(--ok);
    font-weight: 600;
  }
  .err {
    color: var(--bad);
  }
</style>
