import { describe, expect, it } from 'vitest';
import { versionLabel, watchState } from './playable-state';

describe('watchState', () => {
  it('sem nenhuma versão pronta não deixa assistir', () => {
    expect(watchState({ originalState: null })).toEqual({ canWatch: false, reason: 'Nenhuma versão pronta' });
    expect(watchState({ originalState: 'off', versions: [{ state: 'failed' }] })).toEqual({ canWatch: false, reason: 'Nenhuma versão pronta' });
  });
  it('original pronto deixa assistir', () => {
    expect(watchState({ originalState: 'ready' })).toEqual({ canWatch: true, reason: null });
  });
  it('só versões em preparo explica que estão em preparo', () => {
    expect(watchState({ originalState: 'processing' })).toEqual({ canWatch: false, reason: 'Versões em preparo' });
    expect(watchState({ originalState: 'off', versions: [{ state: 'queued' }] })).toEqual({ canWatch: false, reason: 'Versões em preparo' });
  });
  it('versão pronta em qualquer posição vale, mesmo com o original em preparo', () => {
    expect(watchState({ originalState: 'processing', versions: [{ state: 'ready' }] })).toEqual({ canWatch: true, reason: null });
  });
});

describe('versionLabel', () => {
  it('descreve em linguagem simples e esconde o que está desligado', () => {
    expect(versionLabel('original', 'ready')).toBe('Original pronto');
    expect(versionLabel('1080p', 'processing')).toBe('1080p em preparo');
    expect(versionLabel('360p', 'queued')).toBe('360p em preparo');
    expect(versionLabel('720p', 'failed')).toBe('720p falhou');
    expect(versionLabel('2160p', 'off')).toBeNull();
  });
});
