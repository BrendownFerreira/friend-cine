// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spatialNav } from './spatial-nav';

// jsdom não calcula layout: cada botão recebe o retângulo de uma grade 2x2 de 100x40.
const pos = [[0, 0], [120, 0], [0, 60], [120, 60]] as const;
let root: HTMLElement;
let stop: () => void;
let btn: HTMLButtonElement[];

beforeEach(() => {
  root = document.createElement('div');
  btn = pos.map(([left, top], i) => {
    const b = document.createElement('button');
    b.textContent = `b${i}`;
    b.getBoundingClientRect = () => ({ left, top, width: 100, height: 40, right: left + 100, bottom: top + 40, x: left, y: top, toJSON: () => ({}) });
    root.append(b);
    return b;
  });
  document.body.append(root);
  stop = spatialNav(root);
  btn[0]?.focus();
});
afterEach(() => {
  stop();
  root.remove();
});

const press = (key: string) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

describe('spatialNav', () => {
  it('ArrowRight foca o vizinho da direita e ArrowDown o de baixo', () => {
    press('ArrowRight');
    expect(document.activeElement).toBe(btn[1]);
    press('ArrowLeft');
    press('ArrowDown');
    expect(document.activeElement).toBe(btn[2]);
  });

  it('ArrowDown prefere quem divide a faixa horizontal, mesmo mais longe', () => {
    const rect = (left: number, top: number, width: number) => () => ({ left, top, width, height: 40, right: left + width, bottom: top + 40, x: left, y: top, toJSON: () => ({}) });
    // origem larga no alto; um botão curto logo abaixo, fora da faixa; a fileira certa mais abaixo
    const from = document.createElement('button');
    const near = document.createElement('button');
    const row = document.createElement('button');
    from.getBoundingClientRect = rect(0, 200, 300);
    near.getBoundingClientRect = rect(310, 250, 60);
    row.getBoundingClientRect = rect(20, 900, 100);
    root.append(from, near, row);
    from.focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(row);
    [from, near, row].forEach((b) => b.remove());
  });

  it('ArrowDown entre quem divide a faixa vai à fileira mais próxima, não à mais alinhada', () => {
    const rect = (left: number, top: number, width: number) => () => ({ left, top, width, height: 40, right: left + width, bottom: top + 40, x: left, y: top, toJSON: () => ({}) });
    const from = document.createElement('button');
    const near = document.createElement('button');
    const far = document.createElement('button');
    from.getBoundingClientRect = rect(0, 200, 300);
    near.getBoundingClientRect = rect(280, 300, 100);
    far.getBoundingClientRect = rect(100, 700, 100);
    root.append(from, near, far);
    from.focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(near);
    [from, near, far].forEach((b) => b.remove());
  });

  it('ArrowLeft no primeiro não sai da grade', () => {
    press('ArrowLeft');
    expect(document.activeElement).toBe(btn[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(btn[0]);
  });

  it('ignora as setas em campo de texto e dentro de data-nav-trap', () => {
    const input = document.createElement('input');
    input.getBoundingClientRect = () => ({ left: 240, top: 0, width: 100, height: 40, right: 340, bottom: 40, x: 240, y: 0, toJSON: () => ({}) });
    root.append(input);
    btn[1]?.focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(input);
    press('ArrowLeft');
    expect(document.activeElement).toBe(input);
    input.remove();
    root.dataset.navTrap = '';
    btn[0]?.focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(btn[0]);
  });

  it('removido o focado, o foco vai ao vizinho mais próximo', async () => {
    btn[3]?.focus();
    btn[3]?.remove();
    await Promise.resolve();
    expect([btn[1], btn[2]]).toContain(document.activeElement);
  });

  it('Escape dispara nav:close na camada aberta', () => {
    root.dataset.navLayer = '';
    let closed = false;
    root.addEventListener('nav:close', () => (closed = true));
    press('Escape');
    expect(closed).toBe(true);
  });

  it('dentro de uma camada fora do root, a seta parte do alvo: Salvar vai a Cancelar', () => {
    const layer = document.createElement('div');
    layer.dataset.navLayer = '';
    const mk = (label: string, left: number, top: number) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.getBoundingClientRect = () => ({ left, top, width: 100, height: 40, right: left + 100, bottom: top + 40, x: left, y: top, toJSON: () => ({}) });
      return b;
    };
    const input = document.createElement('input');
    input.getBoundingClientRect = () => ({ left: 0, top: 300, width: 220, height: 40, right: 220, bottom: 340, x: 0, y: 300, toJSON: () => ({}) });
    const cancelar = mk('Cancelar', 0, 400);
    const salvar = mk('Salvar', 120, 400);
    layer.append(input, cancelar, salvar);
    document.body.append(layer); // fora do root, como o <dialog> modal
    salvar.focus();
    press('ArrowLeft');
    expect(document.activeElement).toBe(cancelar);
    input.focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(cancelar);
    layer.remove();
  });

  it('camada não modal dentro do trap: as setas andam dentro dela e, de fora, ela não vira escopo', () => {
    root.dataset.navTrap = '';
    const layer = document.createElement('div');
    layer.dataset.navLayer = '';
    layer.dataset.navInline = '';
    const title = document.createElement('h2');
    title.tabIndex = -1;
    const mk = (left: number) => {
      const b = document.createElement('button');
      b.getBoundingClientRect = () => ({ left, top: 200, width: 100, height: 40, right: left + 100, bottom: 240, x: left, y: 200, toJSON: () => ({}) });
      return b;
    };
    const [a, b] = [mk(0), mk(120)];
    layer.append(title, a, b);
    root.append(layer);
    a.focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(b);
    title.focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(a); // título focado: a primeira seta cai no primeiro botão da camada
    root.removeAttribute('data-nav-trap');
    btn[0]?.focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(btn[1]); // de fora, a camada não captura as setas
  });

  it('nav:leave tira o foco de dentro do data-nav-trap para o vizinho de fora', () => {
    const trap = document.createElement('div');
    trap.dataset.navTrap = '';
    root.append(trap);
    const inside = document.createElement('button');
    inside.getBoundingClientRect = () => ({ left: 0, top: 120, width: 100, height: 40, right: 100, bottom: 160, x: 0, y: 120, toJSON: () => ({}) });
    trap.append(inside);
    inside.focus();
    inside.dispatchEvent(new CustomEvent('nav:leave', { bubbles: true, detail: 'ArrowUp' }));
    expect(document.activeElement).toBe(btn[2]);
  });
});
