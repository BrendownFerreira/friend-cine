import { describe, expect, it } from 'vitest';
import { classifyFile, safeTorrentPath } from '../../src/torrent/files.js';

const MB2 = 2 * 1024 * 1024;
const VIDEO = { kind: 'video', chosen: true, lockedReason: null };
const OUTRO = { kind: 'other', chosen: false, lockedReason: 'Não usado pelo Friend Cine' };

describe('classifyFile', () => {
  it.each([
    ['Filme.mkv', 1, VIDEO],
    ['Pasta/Filme.MP4', 1, VIDEO],
    ['Filme.Sample.mkv', 1, { ...VIDEO, chosen: false }],
    ['Filmes/Sample/a.mkv', 1, VIDEO],
    ['resampled.mkv', 1, VIDEO],
    ['a.srt', MB2, { kind: 'subtitle', chosen: true, lockedReason: null }],
    ['a.ASS', 1, { kind: 'subtitle', chosen: true, lockedReason: null }],
    ['a.ssa', 1, { kind: 'subtitle', chosen: true, lockedReason: null }],
    ['a.vtt', 1, { kind: 'subtitle', chosen: true, lockedReason: null }],
    ['a.srt', MB2 + 1, { kind: 'subtitle', chosen: false, lockedReason: 'Maior que 2 MB' }],
    ['a.nfo', 1, OUTRO],
    ['a.jpg', 1, OUTRO],
    ['a.exe', 1, OUTRO],
    ['T/../x.mkv', 1, { kind: 'other', chosen: false, lockedReason: 'Nome de arquivo inválido' }],
    ['../x.mkv', 1, { kind: 'other', chosen: false, lockedReason: 'Nome de arquivo inválido' }],
    ['/etc/x.mkv', 1, { kind: 'other', chosen: false, lockedReason: 'Nome de arquivo inválido' }],
    ['T/a\\b.mkv', 1, { kind: 'other', chosen: false, lockedReason: 'Nome de arquivo inválido' }],
  ])('%s (%i bytes)', (p, size, esperado) => {
    expect(classifyFile(p, size)).toEqual(esperado);
  });
});

describe('caminho longo', () => {
  const comTamanho = (n: number) => `${'a'.repeat(n - 4)}.mkv`;
  it('740 caracteres ainda é livre; 741 fica travado', () => {
    expect(classifyFile(comTamanho(740), 1)).toEqual(VIDEO);
    expect(classifyFile(comTamanho(741), 1)).toEqual({ kind: 'other', chosen: false, lockedReason: 'Caminho longo demais' });
  });
});

describe('safeTorrentPath', () => {
  it('aceita caminho comum e recusa . .. vazio barra inicial contra-barra NUL controle', () => {
    expect(safeTorrentPath('T/a b/ç.mkv')).toBe(true);
    for (const p of ['', '.', '..', 'T/./a', 'T/../a', '/a', 'T//a', 'a\\b', 'a\0b', 'a\tb', 'T/']) expect(safeTorrentPath(p)).toBe(false);
  });
});
