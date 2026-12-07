<script lang="ts">
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  // Área de soltar: aceita arquivos arrastados para qualquer ponto da página e também o seletor.
  type Props = { onfiles: (files: File[]) => void };
  let { onfiles }: Props = $props();

  let input: HTMLInputElement | undefined = $state();
  let dragging = $state(false);

  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  function over(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault(); // sem isso o navegador abre o vídeo na aba e a página some
    dragging = true;
  }
  function leave(e: DragEvent) {
    if (e.relatedTarget === null) dragging = false; // saiu da janela
  }
  function drop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragging = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) onfiles(files);
  }
  function chosen() {
    const files = [...(input?.files ?? [])];
    if (input) input.value = '';
    if (files.length) onfiles(files);
  }
</script>

<svelte:window ondragenter={over} ondragover={over} ondragleave={leave} ondrop={drop} />

<div class="zone" class:dragging data-dropzone>
  <span class="icon"><Icon name="inbox" size={32} /></span>
  <div class="text">
    <h2>{dragging ? 'Solte para enviar' : 'Arraste vídeos para cá'}</h2>
    <p>Pode soltar vários arquivos de uma vez, em qualquer parte da página.</p>
  </div>
  <input bind:this={input} class="visually-hidden" type="file" multiple accept="video/*,.mkv" tabindex="-1" aria-hidden="true" data-file-input onchange={chosen} />
  <Button variant="primary" icon="upload" onclick={() => input?.click()}>Escolher arquivos</Button>
</div>

<style>
  .zone {
    display: grid;
    justify-items: center;
    gap: 16px;
    padding: 40px 24px;
    border: 2px dashed var(--line);
    border-radius: 16px;
    background: var(--surface);
    text-align: center;
    transition:
      border-color 0.2s var(--ease),
      background-color 0.2s var(--ease);
  }
  .zone.dragging {
    border-color: var(--text);
    background: color-mix(in srgb, var(--text) 8%, var(--surface));
  }
  .icon {
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    border-radius: 50%;
    background: var(--raised);
    color: var(--muted);
  }
  h2 {
    font-size: var(--text-xl);
    font-weight: 800;
  }
  p {
    margin-top: 4px;
    color: var(--muted);
  }
  /* deitada só quando o espaço em volta comporta; na coluna estreita da entrada fica em pé */
  @container (min-width: 700px) {
    .zone {
      grid-template-columns: auto 1fr auto;
      justify-items: start;
      gap: 24px;
      padding: 32px 40px;
      text-align: left;
    }
  }
</style>
