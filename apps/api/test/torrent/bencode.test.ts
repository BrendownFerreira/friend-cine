import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { parseTorrentFile } from '../../src/torrent/bencode.js';
import { classifyFile } from '../../src/torrent/files.js';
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
      trackers: ['http://t.example/a'],
    });
    expect(t.infoHash).toMatch(/^[0-9a-f]{40}$/);
  });

  it('rastreadores: announce e depois announce-list, sem repetir, na ordem; mal formado fica de fora', () => {
    const info = { name: 'F.mkv', 'piece length': 16384, pieces: Buffer.alloc(20, 1), length: 1 };
    const buf = encodeBencode({
      announce: 'udp://a.example:80',
      'announce-list': [['https://b.example/x?k=1', 'udp://a.example:80'], [7], 'solto', ['http://c.example/a']],
      info,
    });
    expect(parseTorrentFile(buf).trackers).toEqual(['udp://a.example:80', 'https://b.example/x?k=1', 'http://c.example/a']);
    expect(parseTorrentFile(encodeBencode({ info })).trackers).toEqual([]);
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

  it.each([['../x'], ['/etc/x'], ['a\\b'], ['a/b']])('mantém %s no arquivo e o classifyFile o trava', (p) => {
    const t = makeTorrent({ name: 'T', files: [{ path: [p, 'c.mkv'], length: 1 }] });
    const f = parseTorrentFile(t.buf).files[0]!;
    expect(classifyFile(f.path, f.size)).toEqual({ kind: 'other', chosen: false, lockedReason: 'Nome de arquivo inválido' });
  });

  it('barra dentro de um componente não colide com subpasta; repetido trava do segundo em diante', () => {
    const t = makeTorrent({
      name: 'T',
      files: [
        { path: ['a/b', 'c.mkv'], length: 1 }, { path: ['a', 'b', 'c.mkv'], length: 2 },
        { path: ['a.mkv'], length: 3 }, { path: ['a.mkv'], length: 4 }, { path: ['a.mkv'], length: 5 },
      ],
    });
    const r = parseTorrentFile(t.buf).files;
    expect(r.map((f) => f.index)).toEqual([0, 1, 2, 3, 4]);
    expect(r.map((f) => classifyFile(f.path, f.size).lockedReason)).toEqual(['Nome de arquivo inválido', null, null, 'Nome de arquivo inválido', 'Nome de arquivo inválido']);
    expect(new Set(r.map((f) => f.path)).size).toBe(5);
  });

  const P = '6:pieces20:' + 'x'.repeat(20);
  const raiz = (info: string, extra = '') => Buffer.from(`d${extra}4:infod${info}ee`);
  const base = `6:lengthi1e4:name1:a${P}`;

  it('__proto__ é chave comum: não derruba, não herda e não altera nada', () => {
    recusa(raiz(`6:lengthi1e4:named9:__proto__3:abce${P}`), 'nome');
    recusa(raiz(`9:__proto__${'d' + P + 'e'}6:lengthi1e4:name1:a`), 'pieces');
    expect(parseTorrentFile(raiz(`9:__proto__3:abc${base}`)).name).toBe('a');
  });

  it('aceita híbrido (pieces e file tree) como v1', () => {
    expect(parseTorrentFile(makeTorrent({ name: 'h.mkv', length: 3, fileTree: true }).buf).totalSize).toBe(3);
  });

  it('recusa truncado, bytes sobrando e inteiros mal formados', () => {
    const ok = makeTorrent({ name: 'a.mkv', length: 1 }).buf;
    recusa(Buffer.from(`d4:infod${base}`), 'truncado');
    recusa(Buffer.concat([ok, Buffer.from('x')]), 'bytes sobrando');
    expect(parseTorrentFile(raiz(base)).totalSize).toBe(1);
    recusa(raiz(`6:lengthi03e4:name1:a${P}`), 'inteiro mal formado');
    recusa(raiz(`6:lengthi-0e4:name1:a${P}`), 'inteiro mal formado');
  });

  it('recusa string com comprimento acima do que resta', () => {
    recusa(raiz(`6:lengthi1e4:name99:a${P}`), 'texto maior que o resto');
  });

  it('recusa aninhamento de 33 níveis e aceita 32', () => {
    const fundo = (n: number) => raiz(base, `1:x${'l'.repeat(n)}${'e'.repeat(n)}`);
    expect(parseTorrentFile(fundo(30)).name).toBe('a');
    recusa(fundo(32), 'aninhamento');
  });

  it('o infoHash é o SHA-1 dos bytes originais de info, mesmo fora da ordem canônica', () => {
    const info = Buffer.from(`d2:zzli1ee6:lengthi5e4:name1:a12:piece lengthi16384e${P}e`);
    const t = Buffer.concat([Buffer.from('d8:announce1:x4:info'), info, Buffer.from('e')]);
    expect(parseTorrentFile(t).infoHash).toBe(createHash('sha1').update(info).digest('hex'));
  });

  it.each([
    ['listas aninhadas rasas', () => Buffer.from('d1:al' + 'de'.repeat(5_000_000) + 'ee')],
    ['textos vazios', () => Buffer.from('l' + '0:'.repeat(5_000_000) + 'e')],
    ['inteiro de 10 MB', () => Buffer.from('i' + '9'.repeat(10_000_000) + 'e')],
  ])('recusa rápido: %s', (n, mk) => {
    const buf = mk();
    const t0 = Date.now();
    recusa(buf, n === 'inteiro de 10 MB' ? 'inteiro mal formado' : 'estrutura grande demais');
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('recusa torrent com arquivos demais', () => {
    const files = Array.from({ length: 20001 }, (_, i) => ({ path: [`f${i}`], length: 1 }));
    recusa(makeTorrent({ name: 'T', files }).buf, 'Torrent com arquivos demais');
    const ok = Array.from({ length: 20000 }, (_, i) => ({ path: [`f${i}`], length: 1 }));
    expect(parseTorrentFile(makeTorrent({ name: 'T', files: ok }).buf).files).toHaveLength(20000);
  });

  it('um info aninhado depois do info de topo não troca os bytes do info hash', () => {
    const { info, infoHash } = makeTorrent({ name: 'a.mkv', length: 5 });
    // raiz montada à mão: info (de topo) e, depois dele, a chave `z` com outro dicionário que também tem uma chave `info`
    const buf = Buffer.concat([Buffer.from('d4:info'), info, encodeBencode('z'), encodeBencode({ info: { a: 1 } }), Buffer.from('e')]);
    expect(parseTorrentFile(buf).infoHash).toBe(infoHash);
  });

  it('recusa torrent só da versão 2', () => {
    const msg = 'Este .torrent é só da versão 2 do BitTorrent, que o Friend Cine ainda não lê. Procure uma versão com a compatibilidade da versão 1.';
    recusa(makeTorrent({ name: 'v2.mkv', length: 1, pieces: false, fileTree: true }).buf, msg);
  });

  it('recusa raiz que não é dicionário, sem info e name inválido', () => {
    recusa(encodeBencode([1]), 'raiz');
    recusa(encodeBencode({ announce: 'x' }), 'info');
    for (const n of ['..', '.', '', 'a/b', 'a\\b', 'a\0b', 'a\nb'])
      recusa(makeTorrent({ name: n, length: 1 }).buf, 'nome');
  });
});
