<script lang="ts">
  import { tick } from 'svelte';
  import MagnetField from '../torrent/MagnetField.svelte';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  // Envio: aceita arquivos arrastados para qualquer ponto da página (com um véu de tela cheia) e também o seletor.
  // `full` é o convite da Entrada vazia, com as três portas; `compact` são só os botões, no cabeçalho.
  // `onmagnet` devolve a mensagem de erro do servidor ou nulo; `torrent` falso desliga o magnet e o .torrent.
  type Props = {
    onfiles: (files: File[]) => void;
    torrent?: boolean;
    onmagnet?: (magnet: string) => Promise<string | null>;
    variant?: 'full' | 'compact';
    /** só no `full`: reler a lista, para o que caiu na pasta `importar/` */
    onrefresh?: () => Promise<void>;
  };
  let { onfiles, torrent = true, onmagnet, variant = 'compact', onrefresh }: Props = $props();

  const uid = $props.id();
  let input: HTMLInputElement | undefined = $state();
  let magnetOpen = $state(false);
  let dragging = $state(false);
  let refreshing = $state(false);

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
  // o foco volta ao botão quando estava no campo que fecha (a recuperação global de foco o levaria ao vizinho) ou se perdeu
  async function closeMagnet() {
    const inside = document.getElementById(`${uid}-magnet`)?.contains(document.activeElement) ?? false;
    magnetOpen = false;
    await tick();
    if (inside || document.activeElement === document.body) document.getElementById(`${uid}-btn`)?.focus({ preventScroll: true });
  }
  function chosen() {
    const files = [...(input?.files ?? [])];
    if (input) input.value = '';
    if (files.length) onfiles(files);
  }
  async function refresh() {
    refreshing = true;
    await onrefresh?.();
    refreshing = false;
  }
</script>

<svelte:window ondragenter={over} ondragover={over} ondragleave={leave} ondrop={drop} />

{#snippet pick(variantOf: 'primary' | 'secondary')}
  <Button variant={variantOf} icon="upload" onclick={() => input?.click()}>Escolher arquivos</Button>
{/snippet}
{#snippet magnetButton()}
  <Button
    id="{uid}-btn"
    variant="secondary"
    disabled={!torrent}
    aria-expanded={torrent ? magnetOpen : undefined}
    aria-controls={magnetOpen ? `${uid}-magnet` : undefined}
    aria-describedby={torrent ? undefined : `${uid}-off`}
    onclick={() => (magnetOpen = !magnetOpen)}
  >
    Colar link magnético
  </Button>
{/snippet}
{#snippet magnetPanel()}
  {#if !torrent}<p id="{uid}-off" class="off">O torrent não está disponível neste servidor</p>{/if}
  {#if magnetOpen && onmagnet}
    <div id="{uid}-magnet" class="panel"><MagnetField onadd={onmagnet} onclose={closeMagnet} /></div>
  {/if}
{/snippet}

<input bind:this={input} class="visually-hidden" type="file" multiple accept={torrent ? 'video/*,.mkv,.torrent' : 'video/*,.mkv'} tabindex="-1" aria-hidden="true" data-file-input onchange={chosen} />

{#if variant === 'full'}
  <div class="invite" data-dropzone>
    <div class="lead">
      <span class="icon"><Icon name="inbox" size={32} /></span>
      <h2>Nada esperando classificação</h2>
      <p>Traga vídeos por uma destas portas. Cada um aparece aqui com um título sugerido, e você só confere.</p>
    </div>
    <ul class="doors" aria-label="Formas de trazer vídeos">
      <li>
        <h3>Do seu computador</h3>
        <p>Arraste vídeos para qualquer parte da página, vários de uma vez.</p>
        {@render pick('primary')}
      </li>
      <li>
        <h3>Por torrent</h3>
        <p>Cole um link magnético ou solte um arquivo .torrent. Você escolhe os arquivos antes de baixar.</p>
        {@render magnetButton()}
      </li>
      <li>
        <h3>Pela pasta importar</h3>
        <p>O que for copiado para a pasta <code>importar</code> do servidor entra aqui sozinho em alguns segundos.</p>
        <Button variant="ghost" icon="refresh" loading={refreshing} onclick={refresh}>Verificar de novo</Button>
      </li>
    </ul>
    {@render magnetPanel()}
  </div>
{:else}
  <div class="compact" data-dropzone>
    <div class="buttons">
      {@render pick('secondary')}
      {@render magnetButton()}
    </div>
    <p class="hint">ou arraste vídeos e .torrent para qualquer parte da página</p>
    {@render magnetPanel()}
  </div>
{/if}

<!-- o véu só desenha: o soltar é tratado na janela, então ele nunca captura o ponteiro -->
{#if dragging}
  <div class="veil" aria-hidden="true">
    <div class="veil-box">
      <Icon name="upload" size={40} />
      <p class="veil-title">Solte para enviar</p>
      <p>Vídeos entram nos envios; arquivos .torrent viram download.</p>
    </div>
  </div>
{/if}

<style>
  /* convite: a lista vazia vira a própria área de soltar */
  .invite {
    display: grid;
    gap: 28px;
    padding: clamp(24px, 5vw, 48px);
    border: 2px dashed var(--line);
    border-radius: 16px;
    background: var(--surface);
  }
  .lead {
    display: grid;
    justify-items: start;
    gap: 8px;
    max-width: 60ch;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    margin-bottom: 8px;
    border-radius: 50%;
    background: var(--raised);
    color: var(--accent);
  }
  .lead h2 {
    font-size: var(--text-2xl);
    font-weight: 800;
    line-height: 1.15;
    text-wrap: balance;
  }
  .lead p,
  .doors p {
    color: var(--muted);
  }
  .doors {
    display: grid;
    gap: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .doors li {
    display: grid;
    align-content: start;
    justify-items: start;
    gap: 8px;
    padding: 20px 0;
    border-top: 1px solid var(--line);
  }
  .doors h3 {
    font-size: var(--text-md);
    font-weight: 700;
  }
  .doors p {
    margin-bottom: 4px;
    font-size: var(--text-ui);
  }
  code {
    padding: 1px 6px;
    border-radius: var(--radius-xs);
    background: var(--raised);
    color: var(--text);
    font-size: 0.95em;
  }
  @container (min-width: 760px) {
    .doors {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .doors li {
      padding: 4px 24px 4px 0;
      border-top: 0;
    }
    .doors li + li {
      padding-left: 24px;
      border-left: 1px solid var(--line);
    }
  }

  /* compacto: os botões do cabeçalho, alinhados à direita quando há espaço */
  .compact {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .hint {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  /* sem ponteiro fino não há o que arrastar */
  @media (hover: none) {
    .hint {
      display: none;
    }
  }
  @container (max-width: 520px) {
    .buttons {
      display: grid;
      width: 100%;
    }
  }
  .panel,
  .off {
    flex-basis: 100%;
    width: 100%;
  }
  .off {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-ui);
  }

  /* o véu cobre a tela durante o arrasto: o único movimento próprio da Entrada */
  .veil {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    display: grid;
    padding: max(16px, var(--safe-top)) max(16px, var(--safe-right)) max(16px, var(--safe-bottom)) max(16px, var(--safe-left));
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(6px);
    pointer-events: none;
  }
  .veil-box {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 8px;
    border: 2px dashed var(--accent);
    border-radius: 16px;
    color: var(--muted);
    text-align: center;
  }
  .veil-box :global(svg) {
    color: var(--accent);
  }
  .veil-title {
    color: var(--text);
    font-size: var(--text-3xl);
    font-weight: 800;
  }
  @media (prefers-reduced-motion: no-preference) {
    .veil {
      animation: veil-in 0.18s var(--ease);
    }
    .veil-box {
      animation: veil-box-in 0.3s var(--ease);
    }
  }
  @keyframes veil-in {
    from {
      opacity: 0;
    }
  }
  @keyframes veil-box-in {
    from {
      transform: scale(0.97);
    }
  }
</style>
