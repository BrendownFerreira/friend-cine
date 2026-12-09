import { describe, expect, it } from 'vitest';
import { originalState } from '../../src/catalog/titles.js';

const v = (state: string, audio: [string, string | null][]) => ({ state, source: { audioTracks: audio.map(([s, renditionDir]) => ({ state: s, renditionDir })) } });

describe('originalState (listas do catálogo)', () => {
  it('sem versão: nulo', () => expect(originalState(undefined)).toBeNull());
  it('pronta com áudio ligado ainda convertendo aparece em preparo', () => expect(originalState(v('ready', [['processing', null]]))).toBe('processing'));
  it('pronta com um áudio pronto, mesmo com outro na fila, está pronta', () => expect(originalState(v('ready', [['ready', '1/1/audio/1'], ['queued', null]]))).toBe('ready'));
  it('pronta sem áudio, ou com todos falhos, está pronta', () => {
    expect(originalState(v('ready', []))).toBe('ready');
    expect(originalState(v('ready', [['failed', null]]))).toBe('ready');
  });
  it('fora de pronta, vale o estado da versão', () => expect(originalState(v('failed', [['queued', null]]))).toBe('failed'));
});
