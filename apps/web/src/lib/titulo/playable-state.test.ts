import { describe, expect, it } from 'vitest';
import type { VersionState } from '@friend-cine/shared';
import { NO_READY_VERSION, episodeLabel, missingEpisodeLabel, openingSeasonId, pickRoomSource, qualityName, seasonWhy, slotName, versionLabel, watchState } from './playable-state';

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
  it('com as fontes do detalhe, versão pronta sem master é áudio em preparo (a API só dá o master com o áudio resolvido)', () => {
    const ready = { originalState: 'ready' as const, versions: [{ state: 'ready' as const }] };
    expect(watchState({ ...ready, sources: [{ masterUrl: null }] })).toEqual({ canWatch: false, reason: 'Áudio em preparo' });
    expect(watchState({ ...ready, sources: [{ masterUrl: null }, { masterUrl: '/c.m3u8' }] })).toEqual({ canWatch: true, reason: null });
    expect(watchState({ ...ready, sources: [{ masterUrl: '/o.m3u8' }] })).toEqual({ canWatch: true, reason: null });
    // sem as fontes (detalhe não carregou) segue a regra da versão
    expect(watchState(ready)).toEqual({ canWatch: true, reason: null });
    // sem versão pronta as fontes não mudam o motivo
    expect(watchState({ originalState: 'processing', sources: [{ masterUrl: null }] })).toEqual({ canWatch: false, reason: 'Versões em preparo' });
  });
});

describe('episódio sem arquivo', () => {
  it('nunca abre sala: sem playable não há versão pronta, com ou sem data de estreia', () => {
    // par positivo: o mesmo cálculo liberado quando o episódio tem arquivo pronto
    expect(watchState({ originalState: 'ready' }).canWatch).toBe(true);
    // o card passa originalState null quando playableId é null, seja qual for a data
    expect(watchState({ originalState: null })).toEqual({ canWatch: false, reason: 'Nenhuma versão pronta' });
    expect(watchState({ originalState: null, versions: [] }).canWatch).toBe(false);
  });
});

describe('openingSeasonId', () => {
  const t = (id: number, number: number, episodesWithFile: number) => ({ id, number, episodesWithFile });
  it('abre a primeira temporada, pelo número, que tem algum episódio com arquivo', () => {
    // quem tem só a T3 com arquivo não abre na T1 vazia; fora de ordem na entrada, vale o menor número
    expect(openingSeasonId([t(30, 3, 2), t(10, 1, 0), t(20, 2, 0)])).toBe(30);
    expect(openingSeasonId([t(50, 5, 1), t(30, 3, 4), t(10, 1, 0)])).toBe(30);
  });
  it('com arquivo na primeira, fica na primeira (par positivo)', () => {
    expect(openingSeasonId([t(10, 1, 3), t(30, 3, 2)])).toBe(10);
  });
  it('nenhuma com arquivo: a primeira, como antes; sem temporadas, 0', () => {
    expect(openingSeasonId([t(20, 2, 0), t(10, 1, 0)])).toBe(10);
    expect(openingSeasonId([])).toBe(0);
  });
});

describe('seasonWhy', () => {
  const e = (playableId: number | null, state: VersionState | null) => ({ playableId, state });
  it('algum episódio em preparo: versões em preparo, mesmo com outro que falhou', () => {
    expect(seasonWhy([e(1, 'queued'), e(null, null)])).toBe('Versões em preparo');
    expect(seasonWhy([e(1, 'failed'), e(2, 'processing')])).toBe('Versões em preparo');
  });
  it('com arquivo mas nenhum pronto nem em preparo: nenhuma versão pronta', () => {
    expect(seasonWhy([e(1, 'failed'), e(2, 'off'), e(null, null)])).toBe(NO_READY_VERSION);
  });
  it('nenhum com arquivo: diz que a temporada ainda não tem arquivo', () => {
    expect(seasonWhy([e(null, null), e(null, null)])).toBe('Nenhum episódio desta temporada tem arquivo ainda');
    expect(seasonWhy([])).toBe('Nenhum episódio desta temporada tem arquivo ainda');
  });
});

describe('missingEpisodeLabel', () => {
  it('data futura diz quando estreia, com o ano e sem recuo de fuso', () => {
    expect(missingEpisodeLabel('2027-01-12', '2026-12-07')).toBe('Estreia em 12 de janeiro de 2027');
    expect(missingEpisodeLabel('2026-12-08', '2026-12-07')).toBe('Estreia em 8 de dezembro de 2026');
  });
  it('data passada, igual a hoje ou ausente diz que ainda não está no acervo', () => {
    expect(missingEpisodeLabel('2026-12-06', '2026-12-07')).toBe('Ainda não está no acervo');
    expect(missingEpisodeLabel('2026-12-07', '2026-12-07')).toBe('Ainda não está no acervo');
    expect(missingEpisodeLabel(null, '2026-12-07')).toBe('Ainda não está no acervo');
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

describe('episodeLabel', () => {
  it('monta T<temporada>:E<número>', () => {
    expect(episodeLabel(2, 3)).toBe('T2:E3');
    expect(episodeLabel(0, 1)).toBe('T0:E1');
  });
});
