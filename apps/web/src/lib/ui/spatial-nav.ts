// Navegação por setas (teclado e controle remoto): move o foco pela geometria dos focáveis.
// Convenções: input/textarea/select e [data-nav-trap] (o player) ficam com as setas; Escape/Voltar
// dispara o evento "nav:close" no [data-nav-layer] mais próximo (menus e modais escutam e fecham).
// [data-nav-inline] marca uma camada que não é modal (a tela do fim sobre o player): dentro dela as setas andam
// mesmo dentro do trap, e de fora ela não vira o escopo das setas.
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
// camada aberta: um <dialog> fechado continua no DOM e não conta
const OPEN_LAYER = '[data-nav-layer]:is(:not(dialog),dialog[open])';
const MODAL_LAYER = '[data-nav-layer]:not([data-nav-inline]):is(:not(dialog),dialog[open])';
const BACK_KEYS = ['Escape', 'BrowserBack', 'GoBack'];

type Point = { x: number; y: number };
const center = (r: DOMRect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

export function spatialNav(root: HTMLElement): () => void {
  const focusables = (scope: ParentNode = root) =>
    [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.closest('[inert],[hidden]');
    });

  // vizinho na direção: o centro cai no semiplano e vence quem tem menor distância (eixo cruzado pesa mais);
  // quem divide a faixa do eixo cruzado com a origem (mesma coluna ou linha) tem preferência sobre quem não divide
  function neighbor(from: HTMLElement, key: string, scope: ParentNode, skip?: Element): HTMLElement | undefined {
    const fr = from.getBoundingClientRect();
    const a = center(fr);
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
    const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
    let best: HTMLElement | undefined;
    let bestScore = Infinity;
    let bestShares = false;
    for (const el of focusables(scope)) {
      if (el === from || skip?.contains(el)) continue;
      const er = el.getBoundingClientRect();
      const b = center(er);
      const main = (horizontal ? b.x - a.x : b.y - a.y) * sign;
      const cross = Math.abs(horizontal ? b.y - a.y : b.x - a.x);
      if (main <= 0) continue;
      const shares = horizontal ? er.top < fr.bottom && er.bottom > fr.top : er.left < fr.right && er.right > fr.left;
      const score = main + cross * (shares ? 1 : 3); // na mesma faixa o desvio lateral pesa pouco: vence a fileira mais próxima
      if ((shares && !bestShares) || (shares === bestShares && score < bestScore)) [best, bestScore, bestShares] = [el, score, shares];
    }
    return best;
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (BACK_KEYS.includes(e.key)) {
      const layer = target?.closest(OPEN_LAYER) ?? document.querySelector(OPEN_LAYER);
      if (layer) {
        e.preventDefault();
        layer.dispatchEvent(new CustomEvent('nav:close', { bubbles: true }));
      }
      return;
    }
    if (e.key === 'Enter' && target && !target.matches('a,button,input,select,textarea,summary')) {
      if (target.matches('[role="button"],[role="link"],[role="menuitem"],[tabindex]')) target.click();
      return;
    }
    if (!ARROWS.includes(e.key) || e.shiftKey) return;
    // campo de linha única não usa ArrowUp/ArrowDown: deixa sair
    const singleLine = target instanceof HTMLInputElement && (target.type === 'text' || target.type === 'search') && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
    const trapped = target?.closest('[data-nav-trap]') && !target.closest('[data-nav-inline]');
    if (!singleLine && (trapped || target?.closest('input,textarea,select,[contenteditable="true"]'))) return;
    // o <dialog> modal fica fora do root: o alvo vale como atual também dentro de uma camada aberta
    const current = target?.matches(FOCUSABLE) && (root.contains(target) || target.closest(OPEN_LAYER)) ? target : null;
    // dentro de um modal ou menu aberto, as setas ficam na camada
    const scope = (current ?? target)?.closest(OPEN_LAYER) ?? document.querySelector(MODAL_LAYER) ?? root;
    const next = current ? neighbor(current, e.key, scope) : focusables(scope)[0];
    if (!next) return;
    e.preventDefault();
    next.focus();
  }

  // O player (data-nav-trap) fica com as setas; pelas bordas ele pede "nav:leave" com a direção em detail
  // e o foco vai ao vizinho mais próximo fora dele.
  const onLeave = (e: Event) => {
    if (!(e.target instanceof HTMLElement)) return;
    neighbor(e.target, (e as CustomEvent<string>).detail, root, e.target.closest('[data-nav-trap]') ?? undefined)?.focus();
  };

  // Foco de revisão 3: o focado saiu da tela (rota, menu, modal fechado). O foco vai ao vizinho mais próximo.
  let last: { el: HTMLElement; at: Point } | undefined;
  const onFocusIn = (e: FocusEvent) => {
    if (e.target instanceof HTMLElement) last = { el: e.target, at: center(e.target.getBoundingClientRect()) };
  };
  const observer = new MutationObserver(() => {
    if (!last || last.el.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    const { at } = last;
    last = undefined;
    const dist = (el: HTMLElement) => {
      const c = center(el.getBoundingClientRect());
      return Math.hypot(c.x - at.x, c.y - at.y);
    };
    focusables().sort((x, y) => dist(x) - dist(y))[0]?.focus();
  });

  document.addEventListener('keydown', onKeydown);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('nav:leave', onLeave);
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    document.removeEventListener('keydown', onKeydown);
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('nav:leave', onLeave);
    observer.disconnect();
  };
}
