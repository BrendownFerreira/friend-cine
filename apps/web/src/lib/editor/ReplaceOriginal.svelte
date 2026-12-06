<script lang="ts">
  import UploadButton from './UploadButton.svelte';

  type Props = { playableId: number; onreload: () => void };
  let { playableId, onreload }: Props = $props();
</script>

<div class="replace">
  <p>Envie outro arquivo no lugar do original. As versões geradas, as faixas e as miniaturas são refeitas a partir dele.</p>
  <UploadButton
    label="Trocar o original"
    {playableId}
    replaceOriginal
    confirm={{
      title: 'Trocar o arquivo original?',
      text: 'O novo arquivo substitui o original deste vídeo. Todas as versões geradas, as faixas de áudio e legenda extraídas e as miniaturas serão refeitas, e o vídeo pode ficar indisponível até o fim do processamento.',
      confirmLabel: 'Escolher arquivo',
    }}
    onfinished={onreload}
  />
</div>

<style>
  .replace {
    display: grid;
    gap: 12px;
    justify-items: start;
  }
  p {
    max-width: 62ch;
    color: var(--muted);
  }
</style>
