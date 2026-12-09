<script lang="ts">
  import Field from '../auth/Field.svelte';
  import Modal from './Modal.svelte';

  /**
   * Mostra um link que a API entregou uma vez só (convite ou redefinição). O link vive só nesta janela: quem a abre o guarda
   * enquanto ela está aberta e o apaga em `onclose`. `detail`: para quem e até quando vale.
   */
  type Props = { open: boolean; title: string; link: string; copyLabel: string; detail?: string; note?: string; onclose: () => void };
  let { open, title, link, copyLabel, detail = '', note = 'Se perder, use "Gerar de novo".', onclose }: Props = $props();

  let status = $state('');
  let failed = $state(false);
  let input: HTMLInputElement | undefined = $state();

  $effect(() => {
    if (open) status = '';
    failed = false;
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      status = 'Link copiado';
      failed = false;
    } catch {
      // o http da rede local não tem a área de transferência: seleciona e tenta o comando antigo, que vale dentro do clique
      input?.select();
      failed = !document.execCommand('copy');
      status = failed ? 'Não foi possível copiar. Selecione o link e copie à mão.' : 'Link copiado';
    }
  }
</script>

<Modal {open} {title} submitLabel={copyLabel} cancelLabel="Fechar" errorId="link-erro" onsubmit={copy} {onclose}>
  {#if detail}<p>{detail}</p>{/if}
  <Field id="link-gerado" label="Link" value={link} readonly bind:input />
  <p class="status" role="status" style:color={failed ? 'var(--bad)' : 'var(--ok)'}>{status}</p>
  <p>O link aparece só agora. {note}</p>
</Modal>

<style>
  .status {
    min-height: 1.5em;
    margin-top: -6px;
    font-size: var(--text-sm);
  }
</style>
