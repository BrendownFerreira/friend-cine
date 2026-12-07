import { describe, expect, it } from 'vitest';
import { pickRoomSource, qualityName, slotName, versionLabel, watchState } from './playable-state';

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
  it('o original diz a qualidade quando a resolução é conhecida', () => {
    expect(versionLabel('original', 'ready', { width: 1920, height: 1080 })).toBe('Original 1080p pronto');
    expect(versionLabel('original', 'ready', { width: null, height: null })).toBe('Original pronto');
  });
});

describe('slotName', () => {
  it('original com resolução vira "Original <qualidade>"; as outras posições ficam como são', () => {
    expect(slotName('original', { width: 1280, height: 720 })).toBe('Original 720p');
    expect(slotName('original', null)).toBe('Original');
    expect(slotName('720p', { width: 1920, height: 1080 })).toBe('720p');
  });
});

describe('qualityName', () => {
  it('filme com faixas pretas conta pela largura', () => {
    expect(qualityName(1920, 800)).toBe('1080p');
    expect(qualityName(3840, 2160)).toBe('2160p');
    expect(qualityName(1440, 1080)).toBe('1080p');
  });
});

describe('pickRoomSource', () => {
  const orig = { role: 'original', masterUrl: '/o.m3u8' };
  const custom = { role: 'custom', masterUrl: '/c.m3u8' };
  it('prefere a original quando ela tem master', () => {
    expect(pickRoomSource([custom, orig])).toBe(orig);
  });
  it('só com uma versão custom pronta toca a custom (o master da original daria 404)', () => {
    expect(pickRoomSource([{ role: 'original', masterUrl: null }, custom])).toBe(custom);
  });
  it('sem nenhum master não há o que tocar', () => {
    expect(pickRoomSource([{ role: 'original', masterUrl: null }])).toBeNull();
    expect(pickRoomSource([])).toBeNull();
  });
});
