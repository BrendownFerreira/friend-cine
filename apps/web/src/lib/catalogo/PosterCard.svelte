<script lang="ts" module>
  // só uma prévia toca por vez: o cartão ativo se desarma quando outro começa
  let active: (() => void) | null = null;
</script>

<script lang="ts">
  // `note`: linha curta sob o nome (o papel na coleção); `current`: é o título da página onde a prateleira está
  type Props = { href: string; name: string; posterUrl: string | null; previewUrl?: string | null; note?: string | null; current?: boolean };
  let { href, name, posterUrl, previewUrl = null, note = null, current = false }: Props = $props();

  const HOLD_MS = 400;
  let previewing = $state(false);
  let playing = $state(false);
  let broken = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heldByTouch = false;
  let suppressClick = false;

  // lido na hora: quem liga "reduzir movimento" no meio da sessão vale já
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function arm() {
    if (!previewUrl || reduced()) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (active !== disarm) active?.();
      active = disarm;
      previewing = true;
      suppressClick = heldByTouch;
    }, HOLD_MS);
  }
  function disarm() {
    if (active === disarm) active = null;
    clearTimeout(timer);
    previewing = false;
    playing = false;
  }
  // solta o arquivo ao sair: sem src o navegador para de baixar
  function release(video: HTMLVideoElement) {
    return {
      destroy() {
        video.pause();
        video.removeAttribute('src');
        video.load();
      },
    };
  }
  function onpointerenter(e: PointerEvent) {
    if (e.pointerType === 'mouse') {
      heldByTouch = false;
      arm();
    }
  }
  function onpointerdown(e: PointerEvent) {
    suppressClick = false;
    if (e.pointerType !== 'mouse') {
      heldByTouch = true;
      arm();
    }
  }
  // sem toque pendente não haverá clique a suprimir (no toque, o "leave" vem antes do clique)
  function onpointerleave(e: PointerEvent) {
    if (e.pointerType === 'mouse') suppressClick = false;
    disarm();
  }
  function onpointercancel() {
    suppressClick = false;
    disarm();
  }
  function onpointerup() {
    if (heldByTouch) disarm();
  }
  function onclick(e: MouseEvent) {
    // soltar depois de segurar para ver a prévia não deve abrir o título
    if (suppressClick) e.preventDefault();
    suppressClick = false;
    heldByTouch = false;
  }
  function onfocus(e: FocusEvent) {
    if ((e.currentTarget as HTMLElement).matches(':focus-visible')) arm();
  }
</script>

<a
  class="card"
  {href}
  aria-current={current ? 'page' : undefined}
  {onpointerenter}
  {onpointerleave}
  {onpointerdown}
  {onpointerup}
  {onpointercancel}
  {onclick}
  {onfocus}
  onblur={disarm}
  oncontextmenu={(e) => heldByTouch && e.preventDefault()}
>
  <span class="poster">
    {#if posterUrl && !broken}
      <img src={posterUrl} alt="" loading="lazy" draggable="false" onerror={() => (broken = true)} />
    {:else}
      <span class="fallback" aria-hidden="true">{name}</span>
    {/if}
    {#if previewing && previewUrl}
      <video class:on={playing} src={previewUrl} muted loop autoplay playsinline disablepictureinpicture onplaying={() => (playing = true)} use:release></video>
    {/if}
  </span>
  <span class="name">{name}</span>
  {#if note}<span class="note" class:current>{note}</span>{/if}
</a>

<style>
  .card {
    display: grid;
    gap: 8px;
    text-decoration: none;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
  }
  .poster {
    position: relative;
    display: block;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--raised);
    transition:
      transform 0.2s var(--ease),
      box-shadow 0.2s var(--ease);
  }
  .card:hover .poster,
  .card:focus-visible .poster {
    transform: scale(1.06);
    box-shadow: 0 14px 32px rgb(0 0 0 / 0.55);
  }
  .card:focus-visible {
    outline: none;
  }
  .card:focus-visible .poster {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  img,
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  video {
    opacity: 0;
    transition: opacity 0.2s var(--ease);
  }
  video.on {
    opacity: 1;
  }
  .fallback {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 12px;
    background: linear-gradient(160deg, var(--raised), var(--surface));
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
    text-align: center;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .name {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.3;
  }
  .note {
    margin-top: -4px;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.25;
  }
  .note.current {
    color: var(--text);
    font-weight: 700;
  }
  .card[aria-current] .poster {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
  @media (max-width: 599px) {
    .card {
      gap: 6px;
    }
    .name {
      font-size: var(--text-sm);
      line-height: 1.25;
    }
    .fallback {
      padding: 6px;
      font-size: var(--text-sm);
    }
  }
  .card:hover .name,
  .card:focus-visible .name {
    color: var(--text);
  }
  @media (prefers-reduced-motion: reduce) {
    .card:hover .poster,
    .card:focus-visible .poster {
      transform: none;
    }
  }
</style>
