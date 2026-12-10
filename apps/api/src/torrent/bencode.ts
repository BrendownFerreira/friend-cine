import { createHash } from 'node:crypto';
import { AppError } from '../errors.js';
import { MAX_FILES, uniquePath } from './files.js';

export type ParsedTorrent = {
  infoHash: string;
  name: string;
  files: { index: number; path: string; size: number }[];
  totalSize: number;
  /** `announce` e depois `announce-list`, sem repetir, na ordem; o filtro e o teto ficam com `buildMagnet` */
  trackers: string[];
};

const MAX_DEPTH = 32;
// Teto de trabalho da leitura: conta cada valor e cada chave de dicionário do arquivo inteiro. Um arquivo com 1 componente de caminho
// custa uns 6 nós (20000 arquivos ≈ 120 mil), mas `path.utf-8`, `attr`, `sha1` e caminhos fundos somam mais: com uns 27 nós por
// arquivo (ex.: 8 componentes) 20000 arquivos passam de 500 mil e o .torrent é recusado, mesmo abaixo de MAX_FILES.
const MAX_NODES = 500_000;
const MAX_INT_CHARS = 20;
const fail = (m: string) => new AppError('VALIDATION', `Arquivo .torrent inválido: ${m}`, 400);

type Dict = { [k: string]: Val };
type Val = number | Buffer | Val[] | Dict;

/** Leitor estrito; anota a faixa de bytes do valor de `info` na raiz para o SHA-1 sair dos bytes originais. */
function decode(buf: Buffer): { root: Val; info: Buffer | null } {
  let pos = 0;
  let nodes = 0;
  let info: Buffer | null = null;
  const count = () => {
    if (++nodes > MAX_NODES) throw fail('estrutura grande demais');
  };

  const int = (): number => {
    // procura o `e` só numa janela curta: o resto é recusado sem varrer o arquivo
    let end = -1;
    for (let i = pos; i < buf.length && i <= pos + MAX_INT_CHARS; i++) if (buf[i] === 0x65) { end = i; break; }
    if (end < 0) throw fail('inteiro mal formado');
    const s = buf.toString('latin1', pos, end);
    if (!/^(0|-?[1-9][0-9]*)$/.test(s)) throw fail('inteiro mal formado');
    pos = end + 1;
    return Number(s);
  };

  const str = (): Buffer => {
    let colon = -1;
    for (let i = pos; i < buf.length && i <= pos + 16; i++) if (buf[i] === 0x3a) { colon = i; break; }
    const lenS = colon < 0 ? '' : buf.toString('latin1', pos, colon);
    if (!/^(0|[1-9][0-9]{0,15})$/.test(lenS)) throw fail('comprimento de texto mal formado');
    const len = Number(lenS);
    if (len > buf.length - colon - 1) throw fail('texto maior que o resto do arquivo');
    const out = buf.subarray(colon + 1, colon + 1 + len);
    pos = colon + 1 + len;
    return out;
  };

  const value = (depth: number): Val => {
    if (depth > MAX_DEPTH) throw fail('aninhamento profundo demais');
    count();
    const c = buf[pos];
    if (c === undefined) throw fail('arquivo truncado');
    if (c === 0x69) { pos++; return int(); }
    if (c === 0x6c) {
      pos++;
      const l: Val[] = [];
      while (buf[pos] !== 0x65) {
        if (pos >= buf.length) throw fail('arquivo truncado');
        l.push(value(depth + 1));
      }
      pos++;
      return l;
    }
    if (c === 0x64) {
      pos++;
      const d: Dict = Object.create(null); // `__proto__` vira chave comum
      while (buf[pos] !== 0x65) {
        if (pos >= buf.length) throw fail('arquivo truncado');
        count();
        const k = str().toString('utf8');
        const start = pos;
        d[k] = value(depth + 1);
        if (depth === 1 && k === 'info') info = buf.subarray(start, pos);
      }
      pos++;
      return d;
    }
    if (c >= 0x30 && c <= 0x39) return str();
    throw fail('byte inesperado');
  };

  const root = value(1);
  if (pos !== buf.length) throw fail('bytes sobrando depois do fim');
  return { root, info };
}

const isDict = (v: Val | undefined): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v) && !Buffer.isBuffer(v);
const text = (v: Val | undefined): string | null => (Buffer.isBuffer(v) ? v.toString('utf8') : null);
// eslint-disable-next-line no-control-regex
const BAD_NAME = /[\u0000-\u001f\u007f/\\]/;

function size(v: Val | undefined): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw fail('tamanho de arquivo inválido');
  return v;
}

export function parseTorrentFile(buf: Buffer): ParsedTorrent {
  const { root, info: infoBytes } = decode(buf);
  if (!isDict(root)) throw fail('a raiz não é um dicionário');
  const info = root.info;
  if (!isDict(info) || !infoBytes) throw fail('falta o dicionário info');
  if (!Buffer.isBuffer(info.pieces)) {
    if (info['file tree'] !== undefined)
      throw new AppError('VALIDATION', 'Este .torrent é só da versão 2 do BitTorrent, que o Friend Cine ainda não lê. Procure uma versão com a compatibilidade da versão 1.', 400);
    throw fail('falta pieces');
  }
  const name = text(info['name.utf-8']) ?? text(info.name);
  if (name === null || name === '' || name === '.' || name === '..' || BAD_NAME.test(name)) throw fail('nome do torrent inválido');

  let files: { index: number; path: string; size: number }[];
  if (Array.isArray(info.files)) {
    if (info.files.length > MAX_FILES) throw new AppError('VALIDATION', 'Torrent com arquivos demais', 400);
    const seen = new Set<string>();
    files = info.files.map((f, index) => {
      if (!isDict(f)) throw fail('arquivo mal formado');
      const comps = [f['path.utf-8'], f.path].find(Array.isArray);
      if (!comps) throw fail('arquivo sem caminho');
      const parts = comps.map((c) => text(c));
      if (parts.length === 0 || parts.some((p) => p === null)) throw fail('caminho de arquivo mal formado');
      // `/` dentro de um componente viraria subpasta: vira `\`, que o safeTorrentPath recusa
      const p = uniquePath(seen, [name, ...parts.map((c) => c!.replaceAll('/', '\\'))].join('/'), index);
      return { index, path: p, size: size(f.length) };
    });
  } else files = [{ index: 0, path: name, size: size(info.length) }];

  // rastreador mal formado não recusa o arquivo: só fica de fora
  const tiers = Array.isArray(root['announce-list']) ? root['announce-list'] : [];
  const urls = [root.announce, ...tiers.flatMap((t) => (Array.isArray(t) ? t : []))].map(text).filter((t): t is string => !!t);

  return {
    infoHash: createHash('sha1').update(infoBytes).digest('hex'),
    name,
    files,
    totalSize: files.reduce((a, f) => a + f.size, 0),
    trackers: [...new Set(urls)],
  };
}
