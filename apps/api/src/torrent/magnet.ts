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
  let v2 = false;
  for (const xt of params.getAll('xt')) {
    const m = /^urn:(btih|btmh):(.*)$/i.exec(xt);
    if (!m) continue;
    // o btih tem preferência sobre o btmh (magnet híbrido), em qualquer ordem: o hash que o motor e o banco usam é o do v1
    if (m[1]!.toLowerCase() === 'btmh') {
      v2 = true;
      continue;
    }
    if (infoHash) continue;
    const v = m[2]!;
    let hex: string | null = null;
    if (/^[0-9a-f]{40}$/i.test(v)) hex = v.toLowerCase();
    else if (/^[a-z2-7]{32}$/i.test(v)) hex = base32ToHex(v);
    if (!hex) throw bad(INVALID);
    infoHash = hex;
  }
  if (!infoHash && v2) throw bad('Este link magnético é só da versão 2 do BitTorrent, que o Friend Cine ainda não lê. Use um link com o identificador btih (xt=urn:btih:…)');
  if (!infoHash) throw bad('O link magnético não traz o identificador do torrent (xt=urn:btih:…)');
  // eslint-disable-next-line no-control-regex
  const dn = (params.get('dn') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  return { infoHash, name: dn || null };
}

const MAX_TRACKERS = 10;

/**
 * O magnet que vai ao motor: só `xt`, `dn` e até 10 `tr` http, https ou udp. `ws`, `xs`, `as`, `x.pe` e o resto ficam de fora
 * (o motor buscaria esses endereços a mando de quem enviou o link). Chame depois de `parseMagnet` aceitar o link.
 */
export function sanitizeMagnet(uri: string): string {
  const params = new URLSearchParams(uri.slice(8));
  // o btih primeiro: é o hash que o serviço guarda, e o motor tem de achar o torrent por ele
  const xts = params.getAll('xt');
  const xt = xts.find((v) => /^urn:btih:[A-Za-z0-9]+$/i.test(v)) ?? xts.find((v) => /^urn:btmh:[A-Za-z0-9]+$/i.test(v));
  const out = [`xt=${xt}`];
  const dn = params.get('dn');
  if (dn) out.push(`dn=${encodeURIComponent(dn)}`);
  const trackers = params.getAll('tr').filter((t) => {
    try {
      return ['http:', 'https:', 'udp:'].includes(new URL(t).protocol);
    } catch {
      return false;
    }
  });
  for (const t of trackers.slice(0, MAX_TRACKERS)) out.push(`tr=${encodeURIComponent(t)}`);
  return `magnet:?${out.join('&')}`;
}

const okTracker = (t: string): boolean => {
  try {
    return ['http:', 'https:', 'udp:'].includes(new URL(t).protocol);
  } catch {
    return false;
  }
};

/**
 * O link que o banco guarda (torrents.magnet e torrent_refs.magnet): `xt` com o código em hex minúsculo, `dn` sem caracteres de
 * controle e até 10 `tr` http, https ou udp, na ordem dada. Pode levar a chave de um rastreador privado: nunca vai a log nem à atividade.
 */
export function buildMagnet(infoHash: string, name: string | null, trackers: readonly string[] = []): string {
  const out = [`xt=urn:btih:${infoHash.toLowerCase()}`];
  // eslint-disable-next-line no-control-regex
  const dn = (name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  if (dn) out.push(`dn=${encodeURIComponent(dn)}`);
  for (const t of trackers.filter(okTracker).slice(0, MAX_TRACKERS)) out.push(`tr=${encodeURIComponent(t)}`);
  return `magnet:?${out.join('&')}`;
}

/** Valida o link (como `parseMagnet`) e devolve a forma guardada, com o código e o nome que ele traz. */
export function canonicalMagnet(uri: string): { infoHash: string; name: string | null; magnet: string } {
  const { infoHash, name } = parseMagnet(uri);
  return { infoHash, name, magnet: buildMagnet(infoHash, name, new URLSearchParams(uri.slice(8)).getAll('tr')) };
}

/** O link guardado traz ao menos um rastreador. */
export const magnetHasTrackers = (magnet: string): boolean => new URLSearchParams(magnet.slice(8)).has('tr');
