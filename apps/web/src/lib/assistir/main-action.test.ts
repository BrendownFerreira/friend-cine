import { describe, expect, it } from 'vitest';
import type { Progress } from './progress';
import { mainAction, usableProgress } from './main-action';

const prog = (o: Partial<Progress> = {}): Progress => ({ playableId: 5, position: 4360, duration: 7200, updatedAt: 1, finished: false, ...o });
const movie = { kind: 'movie', start: { playableId: 5, code: null }, progressCode: null } as const;
const series = { kind: 'series', start: { playableId: 21, code: 'T1:E1' } } as const;

describe('botão principal da página do título', () => {
  it('filme: Assistir, Continuar (posição) e Assistir de novo', () => {
    expect(mainAction({ ...movie, progress: null })).toEqual({ kind: 'play', playableId: 5, label: 'Assistir', code: null });
    expect(mainAction({ ...movie, progress: prog() })).toEqual({ kind: 'resume', playableId: 5, label: 'Continuar (1:12:40)', code: null });
    expect(mainAction({ ...movie, progress: prog({ finished: true }) })).toEqual({ kind: 'again', playableId: 5, label: 'Assistir de novo', code: null });
  });

  it('filme: registro de outro vídeo é ignorado; sem vídeo para tocar não há ação', () => {
    expect(mainAction({ ...movie, progress: prog({ playableId: 9 }) })?.label).toBe('Assistir');
    expect(mainAction({ ...movie, start: null, progress: prog() })).toBeNull();
  });

  it('série: Assistir, T1:E1 sem registro; Continuar, T1:E3 com registro não visto', () => {
    expect(mainAction({ ...series, progress: null, progressCode: null })).toEqual({ kind: 'play', playableId: 21, label: 'Assistir, T1:E1', code: 'T1:E1' });
    expect(mainAction({ ...series, progress: prog({ playableId: 23 }), progressCode: 'T1:E3' })).toEqual({ kind: 'resume', playableId: 23, label: 'Continuar, T1:E3', code: 'T1:E3' });
  });

  it('série: sem o rótulo do registro, ou com o registro visto, volta ao primeiro episódio', () => {
    expect(mainAction({ ...series, progress: prog({ playableId: 23 }), progressCode: null })?.label).toBe('Assistir, T1:E1');
    expect(mainAction({ ...series, progress: prog({ playableId: 23, finished: true }), progressCode: 'T1:E3' })?.label).toBe('Assistir, T1:E1');
    expect(mainAction({ ...series, start: null, progress: null, progressCode: null })).toBeNull();
  });
});

describe('registro que vale para o botão', () => {
  const playables = [
    { id: 5, episodeId: null, originalState: 'off' as const },
    { id: 21, episodeId: 1, originalState: 'ready' as const },
    { id: 22, episodeId: 2, originalState: 'processing' as const },
    { id: 23, episodeId: 3, originalState: null },
  ];
  it('episódio pronto vale; em preparo, sem versão ou ausente do título, não', () => {
    expect(usableProgress(prog({ playableId: 21 }), playables)).toEqual(prog({ playableId: 21 }));
    expect(usableProgress(prog({ playableId: 22 }), playables)).toBeNull();
    expect(usableProgress(prog({ playableId: 23 }), playables)).toBeNull();
    expect(usableProgress(prog({ playableId: 99 }), playables)).toBeNull();
    expect(usableProgress(null, playables)).toBeNull();
  });
  it('filme vale: a página já confere as versões dele ao montar o botão', () => {
    expect(usableProgress(prog({ playableId: 5 }), playables)).toEqual(prog({ playableId: 5 }));
  });
});
