import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('nickname', () => {
  it('lê o apelido salvo e grava as mudanças', async () => {
    const store = new Map<string, string>([['friend-cine:nickname', 'Ana']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    const { nickname } = await import('./nickname');
    expect(get(nickname)).toBe('Ana');
    nickname.set('Bia');
    expect(store.get('friend-cine:nickname')).toBe('Bia');
  });

  it('valor salvo inválido (vazio ou longo demais) vale como sem apelido', async () => {
    for (const bad of ['', 'x'.repeat(33)]) {
      vi.resetModules();
      vi.stubGlobal('localStorage', { getItem: () => bad, setItem: vi.fn() });
      const { nickname } = await import('./nickname');
      expect(get(nickname)).toBe('');
    }
  });

  it('não grava vazio na carga', async () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem });
    const { nickname } = await import('./nickname');
    expect(get(nickname)).toBe('');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('localStorage que lança não derruba: o apelido fica só em memória', async () => {
    const boom = () => {
      throw new DOMException('bloqueado', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    const { nickname } = await import('./nickname');
    expect(get(nickname)).toBe('');
    expect(() => nickname.set('Ana')).not.toThrow();
    expect(get(nickname)).toBe('Ana');
  });

  it('sem localStorage (acesso à propriedade lança) também funciona', async () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('bloqueado', 'SecurityError');
      },
    });
    try {
      const { nickname } = await import('./nickname');
      expect(get(nickname)).toBe('');
      expect(() => nickname.set('Ana')).not.toThrow();
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});
