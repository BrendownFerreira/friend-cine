<script lang="ts">
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import Confirm from './Confirm.svelte';
  import Section from './Section.svelte';

  type Props = { id: number; name: string; episodic: boolean; ondone: () => void };
  let { id, name, episodic, ondone }: Props = $props();

  let deleteOriginals = $state(false);
  let asking = $state(false);
  let busy = $state(false);
  let error = $state('');

  const what = $derived(episodic ? 'o título, todos os episódios e as versões geradas' : 'o título e as versões geradas');

  async function remove() {
    asking = false;
    busy = true;
    error = '';
    try {
      // a consulta vai como texto: o contrato lê 'true'/'false'
      await apiCall('deleteTitle', { params: { id }, query: { deleteOriginals: deleteOriginals ? 'true' : 'false' } });
      ondone();
    } catch (e) {
      error = e instanceof ApiClientError ? e.message : 'Não foi possível remover.';
      busy = false;
    }
  }
</script>

<Section id="remover" title="Remover do catálogo" hint={`Apaga ${what}. Salas abertas com ele fecham.`}>
  <fieldset>
    <legend>E os arquivos de vídeo?</legend>
    <label>
      <input type="radio" name="destino-{id}" value="entrada" checked={!deleteOriginals} onchange={() => (deleteOriginals = false)} />
      <span><strong>Devolver à Entrada</strong><small>Voltam para a Entrada, prontos para classificar de novo.</small></span>
    </label>
    <label>
      <input type="radio" name="destino-{id}" value="apagar" checked={deleteOriginals} onchange={() => (deleteOriginals = true)} />
      <span><strong>Apagar do disco</strong><small>Some tudo, inclusive os originais. Não dá para desfazer.</small></span>
    </label>
  </fieldset>
  {#if error}<p class="err" role="alert">{error}</p>{/if}
  <div class="act"><Button type="button" loading={busy} onclick={() => (asking = true)}>Remover do catálogo</Button></div>
</Section>

<Confirm
  open={asking}
  title={`Remover "${name}"?`}
  text={deleteOriginals
    ? `Isso apaga ${what}, junto com os arquivos originais do disco. Não dá para desfazer.`
    : `Isso apaga ${what}. Os arquivos originais voltam para a Entrada.`}
  confirmLabel={deleteOriginals ? 'Apagar tudo' : 'Remover do catálogo'}
  danger
  onconfirm={remove}
  oncancel={() => (asking = false)}
/>

<style>
  fieldset {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    min-height: var(--tap);
    padding-block: 8px;
    cursor: pointer;
  }
  input {
    flex: none;
    width: 20px;
    height: 20px;
    margin-top: 2px;
    accent-color: var(--text);
  }
  label span {
    display: grid;
    gap: 2px;
  }
  small {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .err {
    color: var(--bad);
  }
  .act {
    display: flex;
  }
</style>
