import { AppError } from '../errors.js';

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const bad = (m: string) => new AppError('VALIDATION', m, 400);
const INVALID = 'O identificador do torrent no link magnético é inválido';

function base32ToHex(s: string): string | null {
  let bits = '';
  for (const c of s.toLowerCase()) {
    const i = B32.indexOf(c);
    if (i < 0) return null;
    bits += i.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export function parseMagnet(uri: string): { infoHash: string; name: string | null } {
  if (!uri.startsWith('magnet:?')) throw bad('O link magnético precisa começar com magnet:?');
  const params = new URLSearchParams(uri.slice(8));
  let infoHash: string | null = null;
  for (const xt of params.getAll('xt')) {
    const m = /^urn:(btih|btmh):(.*)$/i.exec(xt);
    if (!m) continue;
    const v = m[2]!;
    let hex: string | null = null;
    if (m[1]!.toLowerCase() === 'btih') {
      if (/^[0-9a-f]{40}$/i.test(v)) hex = v.toLowerCase();
      else if (/^[a-z2-7]{32}$/i.test(v)) hex = base32ToHex(v);
    } else if (/^1220[0-9a-f]{64}$/i.test(v)) hex = v.slice(4).toLowerCase();
    if (!hex) throw bad(INVALID);
    infoHash = hex;
    break;
  }
  if (!infoHash) throw bad('O link magnético não traz o identificador do torrent (xt=urn:btih:…)');
  // eslint-disable-next-line no-control-regex
  const dn = (params.get('dn') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  return { infoHash, name: dn || null };
}
