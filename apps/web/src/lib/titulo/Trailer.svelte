<script lang="ts">
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import { PLAYER_ORIGIN, isPlayerError, trailerEmbedUrl, trailerWatchUrl } from './trailer';

  // Botão "Trailer" e o diálogo com o player. O <iframe> só existe com o diálogo aberto: nada vem do YouTube antes do
  // clique, e fechar o destrói (o som para). Sem chave válida, não renderiza nada.
  type Props = { name: string; trailerKey: string | null };
  let { name, trailerKey }: Props = $props();

  const src = $derived(trailerEmbedUrl(trailerKey));
  const watchUrl = $derived(trailerWatchUrl(trailerKey));
  let dialog: HTMLDialogElement | undefined = $state();
  let frame: HTMLIFrameElement | undefined = $state();
  let opener: HTMLElement | null = null;
  let open = $state(false);
  // o player avisa por postMessage quando o vídeo não toca aqui; sem isso fica o texto minúsculo dele num canto
  let failed = $state(false);

  // enablejsapi + origin: o player passa a mandar eventos; "listening" e o addEventListener pedem o onError
  const playerSrc = (url: string) => `${url}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  function listen() {
    const w = frame?.contentWindow;
    for (const m of [{ event: 'listening' }, { event: 'command', func: 'addEventListener', args: ['onError'] }])
      w?.postMessage(JSON.stringify({ ...m, id: 'trailer', channel: 'widget' }), PLAYER_ORIGIN);
  }
  function message(e: MessageEvent) {
    if (open && e.source === frame?.contentWindow && isPlayerError(e.origin, e.data)) failed = true;
  }

  function show(e: MouseEvent) {
    opener = e.currentTarget as HTMLElement;
    failed = false;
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

<svelte:window onmessage={message} />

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
        {#if watchUrl && !failed}<a class="yt" href={watchUrl} target="_blank" rel="noopener noreferrer">Abrir no YouTube</a>{/if}
        <button type="button" class="close" aria-label="Fechar trailer" onclick={hide}><Icon name="close" /></button>
      </div>
      {#if open && failed}
        <div class="failed" role="alert">
          <Icon name="alert" size={32} />
          <p class="lead">Este trailer não está disponível aqui</p>
          <p>O vídeo foi removido ou o dono não deixa tocar fora do YouTube.</p>
          <div class="exits">
            {#if watchUrl}<Button variant="primary" href={watchUrl} target="_blank" rel="noopener noreferrer">Abrir no YouTube</Button>{/if}
            <Button onclick={hide}>Fechar</Button>
          </div>
        </div>
      {:else if open}
        <iframe
          bind:this={frame}
          src={playerSrc(src)}
          onload={listen}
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
  /* mesmo véu escuro dos outros diálogos da casa, mais fechado porque o vídeo é o foco */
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
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .yt {
    display: inline-flex;
    flex: none;
    align-items: center;
    min-height: var(--tap);
    color: var(--muted);
    font-size: var(--text-ui);
    font-weight: 600;
    text-underline-offset: 4px;
  }
  .yt:hover {
    color: var(--text);
  }
  .close {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--text);
    cursor: pointer;
  }
  .close:hover {
    background: var(--raised);
  }
  iframe,
  .failed {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 9;
    border: 0;
    background: #000;
    box-shadow: var(--shadow-modal);
  }
  .failed {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 8px;
    padding: 24px var(--gutter-end) 24px var(--gutter-start);
    background: var(--surface);
    color: var(--muted);
    text-align: center;
  }
  .failed :global(svg) {
    color: var(--warn);
  }
  .failed p {
    max-width: 40ch;
    text-wrap: balance;
  }
  .failed .lead {
    color: var(--text);
    font-size: var(--text-lg);
    font-weight: 700;
  }
  .exits {
    display: flex;
    color: var(--text);
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 8px;
  }
  /* celular: o quadro 16:9 é baixo demais para o recado e os botões; ele cresce o que precisar */
  @media (max-width: 559px) {
    .failed {
      aspect-ratio: auto;
      min-height: calc(100vw * 9 / 16);
    }
  }
  @media (min-width: 720px) {
    .bar {
      padding-left: 0;
    }
    iframe,
    .failed {
      border-radius: var(--radius-lg);
    }
  }
</style>
