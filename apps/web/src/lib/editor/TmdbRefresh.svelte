<script lang="ts">
  import type { Title } from '@friend-cine/shared';
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import Section from './Section.svelte';

  type Props = { titleId: number; onrefreshed: (t: Title) => void };
  let { titleId, onrefreshed }: Props = $props();

  let running = $state(false);
  let result = $state('');
  let error = $state('');

  async function refresh() {
    // sem `disabled`: controle desabilitado perde o foco; a guarda barra o segundo clique
    if (running) return;
    running = true;
    result = error = '';
    try {
      onrefreshed(await apiCall('refreshTitleTmdb', { params: { id: titleId } }));
      result = 'Dados atualizados';
    } catch (e) {
      error = e instanceof ApiClientError ? e.message : 'Algo deu errado';
    } finally {
      running = false;
    }
  }
</script>

<Section id="tmdb" title="Dados do TMDB" hint="Relê classificação, nota, frase, situação, estreia e países. Nome, sinopse, imagens e a classificação escolhida à mão ficam como estão.">
  <div class="act">
    <Button type="button" icon={running ? undefined : 'refresh'} aria-busy={running ? 'true' : undefined} onclick={refresh}>
      {#if running}<Spinner size={18} />Atualizando…{:else}Atualizar dados do TMDB{/if}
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
