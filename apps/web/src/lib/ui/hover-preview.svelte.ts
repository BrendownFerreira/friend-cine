// Prévia em vídeo ao parar o mouse (ou segurar o dedo) sobre um cartão: uma toca por vez em toda a página.
let active: (() => void) | null = null;

const HOLD_MS = 400;

/** Solta o arquivo ao sair: sem src o navegador para de baixar. Use como `use:releaseVideo`. */
export function releaseVideo(video: HTMLVideoElement) {
  return {
    destroy() {
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
  };
}

export class HoverPreview {
  previewing = $state(false);
  playing = $state(false);
  #timer: ReturnType<typeof setTimeout> | undefined;
  #heldByTouch = false;
  #suppressClick = false;
  #url: () => string | null;

  constructor(url: () => string | null) {
    this.#url = url;
  }

  // lido na hora: quem liga "reduzir movimento" no meio da sessão vale já
  #reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  #arm() {
    if (!this.#url() || this.#reduced()) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (active !== this.disarm) active?.();
      active = this.disarm;
      this.previewing = true;
      this.#suppressClick = this.#heldByTouch;
    }, HOLD_MS);
  }

  disarm = () => {
    if (active === this.disarm) active = null;
    clearTimeout(this.#timer);
    this.previewing = false;
    this.playing = false;
  };

  /** Espalhe no elemento clicável: `{...preview.handlers}`. */
  handlers = {
    onpointerenter: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        this.#heldByTouch = false;
        this.#arm();
      }
    },
    onpointerdown: (e: PointerEvent) => {
      this.#suppressClick = false;
      if (e.pointerType !== 'mouse') {
        this.#heldByTouch = true;
        this.#arm();
      }
    },
    // sem toque pendente não haverá clique a suprimir (no toque, o "leave" vem antes do clique)
    onpointerleave: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') this.#suppressClick = false;
      this.disarm();
    },
    onpointercancel: () => {
      this.#suppressClick = false;
      this.disarm();
    },
    onpointerup: () => {
      if (this.#heldByTouch) this.disarm();
    },
    onfocus: (e: FocusEvent) => {
      if ((e.currentTarget as HTMLElement).matches(':focus-visible')) this.#arm();
    },
    onblur: () => this.disarm(),
    oncontextmenu: (e: Event) => {
      if (this.#heldByTouch) e.preventDefault();
    },
  };

  /** Chame no começo do clique: soltar depois de segurar para ver a prévia não conta como clique. Devolve true se o clique vale. */
  takeClick(e: MouseEvent): boolean {
    const ok = !this.#suppressClick;
    if (!ok) e.preventDefault();
    this.#suppressClick = false;
    this.#heldByTouch = false;
    return ok;
  }
}
