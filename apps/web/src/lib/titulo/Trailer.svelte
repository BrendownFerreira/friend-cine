<script lang="ts">
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import { trailerEmbedUrl } from './trailer';

  // Botão "Trailer" e o diálogo com o player. O <iframe> só existe com o diálogo aberto: nada vem do YouTube antes do
  // clique, e fechar o destrói (o som para). Sem chave válida, não renderiza nada.
  type Props = { name: string; trailerKey: string | null };
  let { name, trailerKey }: Props = $props();

  const src = $derived(trailerEmbedUrl(trailerKey));
  let dialog: HTMLDialogElement | undefined = $state();
  let opener: HTMLElement | null = null;
  let open = $state(false);

  function show(e: MouseEvent) {
    opener = e.currentTarget as HTMLElement;
    open = true;
    dialog?.showModal();
  }
  // Fechar é síncrono: o evento close do <dialog> chega numa tarefa depois e, se o diálogo já reabriu, não pode
  // apagar o quadro novo. Ele só conta quando o diálogo fechou por fora deste componente.
  function closed() {
    if (dialog?.open || !open) return;
    open = false;
    opener?.focus();
  }
  function hide() {
    dialog?.close();
    closed();
  }
  $effect(() => {
    dialog?.addEventListener('nav:close', hide);
    return () => dialog?.removeEventListener('nav:close', hide);
  });
</script>

{#if src}
  <Button icon="play" aria-haspopup="dialog" onclick={show}>Trailer</Button>
  <!-- clique no fundo escurecido (fora do quadro) fecha, como o Esc -->
  <dialog
    bind:this={dialog}
    aria-label={`Trailer de ${name}`}
    data-nav-layer
    oncancel={(e) => (e.preventDefault(), hide())}
    onclose={closed}
    onclick={(e) => e.target === dialog && hide()}
  >
    <div class="frame">
      <div class="bar">
        <p>Trailer de {name}</p>
        <button type="button" class="close" aria-label="Fechar trailer" onclick={hide}><Icon name="close" /></button>
      </div>
      {#if open}
        <iframe
          {src}
          title={`Trailer de ${name}`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin"
        ></iframe>
      {/if}
    </div>
  </dialog>
{/if}

<style>
  /* 16:9 tão grande quanto a tela deixa: limitado pela largura e pela altura que sobra depois da barra */
  dialog {
    width: min(100vw, 1280px, calc((100dvh - 120px) * 16 / 9));
    max-width: 100vw;
    max-height: 100dvh;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text);
    overflow: visible;
  }
  dialog::backdrop {
    background: rgb(5 8 14 / 0.88);
    backdrop-filter: blur(6px);
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 0 8px 16px;
  }
  .bar p {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .close {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--text);
    cursor: pointer;
  }
  .close:hover {
    background: var(--raised);
  }
  iframe {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 9;
    border: 0;
    background: #000;
    box-shadow: 0 24px 64px rgb(0 0 0 / 0.55);
  }
  @media (min-width: 720px) {
    .bar {
      padding-left: 0;
    }
    iframe {
      border-radius: 12px;
    }
  }
</style>
