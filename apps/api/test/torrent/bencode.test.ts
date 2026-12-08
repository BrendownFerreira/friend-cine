import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { parseTorrentFile } from '../../src/torrent/bencode.js';
import { encodeBencode, makeTorrent } from './helpers.js';

const recusa = (buf: Buffer, trecho: string) => {
  try {
    parseTorrentFile(buf);
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe('VALIDATION');
    expect((e as AppError).status).toBe(400);
    expect((e as AppError).message).toContain(trecho);
    return;
  }
  throw new Error('não recusou');
};

describe('parseTorrentFile', () => {
  it('lê torrent de um arquivo', () => {
    const t = makeTorrent({ name: 'Filme.mkv', length: 1234 });
    expect(parseTorrentFile(t.buf)).toEqual({
      infoHash: t.infoHash, name: 'Filme.mkv', totalSize: 1234,
      files: [{ index: 0, path: 'Filme.mkv', size: 1234 }],
    });
    expect(t.infoHash).toMatch(/^[0-9a-f]{40}$/);
  });

  it('lê torrent de vários arquivos com o nome na frente', () => {
    const t = makeTorrent({ name: 'Serie', files: [{ path: ['S1', 'a.mkv'], length: 10 }, { path: ['b.srt'], length: 5 }] });
    const r = parseTorrentFile(t.buf);
    expect(r.infoHash).toBe(t.infoHash);
    expect(r.totalSize).toBe(15);
    expect(r.files).toEqual([{ index: 0, path: 'Serie/S1/a.mkv', size: 10 }, { index: 1, path: 'Serie/b.srt', size: 5 }]);
  });

  it('prefere name.utf-8 e path.utf-8', () => {
    const t = makeTorrent({ name: 'x', nameUtf8: 'Pasta ç', files: [{ path: ['a'], pathUtf8: ['ã.mkv'], length: 1 }] });
    const r = parseTorrentFile(t.buf);
    expect(r.name).toBe('Pasta ç');
    expect(r.files[0]!.path).toBe('Pasta ç/ã.mkv');
  });

  it.each([['../x'], ['/etc/x'], ['a\\b']])('mantém o caminho bruto %s (a trava é do classifyFile)', (p) => {
    const t = makeTorrent({ name: 'T', files: [{ path: [p], length: 1 }] });
    expect(parseTorrentFile(t.buf).files[0]!.path).toBe(`T/${p}`);
  });

  it('aceita híbrido (pieces e file tree) como v1', () => {
    expect(parseTorrentFile(makeTorrent({ name: 'h.mkv', length: 3, fileTree: true }).buf).totalSize).toBe(3);
  });

  it('recusa truncado, bytes sobrando e inteiros mal formados', () => {
    const ok = makeTorrent({ name: 'a.mkv', length: 1 }).buf;
    recusa(ok.subarray(0, ok.length - 3), 'Arquivo .torrent inválido');
    recusa(Buffer.concat([ok, Buffer.from('x')]), 'Arquivo .torrent inválido');
    recusa(Buffer.from('d4:infod6:lengthi03ee4:name1:aee'), 'Arquivo .torrent inválido');
    recusa(Buffer.from('d4:infod6:lengthi-0ee4:name1:aee'), 'Arquivo .torrent inválido');
  });

  it('recusa string com comprimento acima do que resta', () => {
    recusa(Buffer.from('d4:info99:abce'), 'Arquivo .torrent inválido');
  });

  it('recusa aninhamento de 33 níveis e aceita 32', () => {
    const aninha = (n: number) => Buffer.from('l'.repeat(n) + 'e'.repeat(n));
    recusa(aninha(33), 'Arquivo .torrent inválido');
    recusa(aninha(32), 'raiz'); // passa do limite de profundidade e cai na regra do dicionário
  });

  it('recusa torrent com arquivos demais', () => {
    const files = Array.from({ length: 20001 }, (_, i) => ({ path: [`f${i}`], length: 1 }));
    recusa(makeTorrent({ name: 'T', files }).buf, 'Torrent com arquivos demais');
    const ok = Array.from({ length: 20000 }, (_, i) => ({ path: [`f${i}`], length: 1 }));
    expect(parseTorrentFile(makeTorrent({ name: 'T', files: ok }).buf).files).toHaveLength(20000);
  });

  it('recusa torrent só da versão 2', () => {
    recusa(makeTorrent({ name: 'v2.mkv', length: 1, pieces: false, fileTree: true }).buf, 'só da versão 2');
  });

  it('recusa raiz que não é dicionário, sem info e name inválido', () => {
    recusa(encodeBencode([1]), 'raiz');
    recusa(encodeBencode({ announce: 'x' }), 'info');
    for (const n of ['..', '.', '', 'a/b', 'a\\b', 'a\0b', 'a\nb'])
      recusa(makeTorrent({ name: n, length: 1 }).buf, 'nome');
  });
});
