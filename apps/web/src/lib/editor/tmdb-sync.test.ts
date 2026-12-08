import { describe, expect, it } from 'vitest';
import { syncResultText } from './tmdb-sync';

describe('syncResultText', () => {
  it('concorda no singular e no plural, episódios atualizados e novos', () => {
    expect(syncResultText({ episodesUpdated: 1, episodesCreated: 1 })).toBe('1 episódio atualizado, 1 novo');
    expect(syncResultText({ episodesUpdated: 2, episodesCreated: 3 })).toBe('2 episódios atualizados, 3 novos');
  });
  it('zero é plural, e as contagens de temporada não entram no texto', () => {
    expect(syncResultText({ episodesUpdated: 0, episodesCreated: 0 })).toBe('0 episódios atualizados, 0 novos');
    expect(syncResultText({ episodesUpdated: 12, episodesCreated: 1 })).toBe('12 episódios atualizados, 1 novo');
  });
});
