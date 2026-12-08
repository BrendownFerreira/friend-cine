import { describe, expect, it } from 'vitest';
import { parseMagnet, sanitizeMagnet } from '../../src/torrent/magnet.js';
import { toBase32 } from './helpers.js';

const HEX = '0123456789abcdef0123456789abcdef01234567';
const erro = (uri: string, msg: string) => expect(() => parseMagnet(uri)).toThrow(msg);

describe('parseMagnet', () => {
  it('btih hex em maiúsculas vira minúsculo', () => {
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX.toUpperCase()}`)).toEqual({ infoHash: HEX, name: null });
  });

  it('btih base32 vira o hex esperado (nos dois sentidos)', () => {
    const b32 = toBase32(Buffer.from(HEX, 'hex'));
    expect(b32).toHaveLength(32);
    expect(parseMagnet(`magnet:?xt=urn:btih:${b32}`).infoHash).toBe(HEX);
    expect(parseMagnet(`magnet:?xt=urn:btih:${b32.toLowerCase()}`).infoHash).toBe(HEX);
  });

  it('magnet híbrido (btih e btmh) dá o hash do btih nas duas ordens', () => {
    const v2 = `xt=urn:btmh:1220${'ab'.repeat(32)}`;
    const v1 = `xt=urn:btih:${HEX}`;
    expect(parseMagnet(`magnet:?${v2}&${v1}`).infoHash).toBe(HEX);
    expect(parseMagnet(`magnet:?${v1}&${v2}`).infoHash).toBe(HEX);
  });

  it('magnet só com btmh (versão 2 pura) é recusado com mensagem clara', () => {
    erro(`magnet:?xt=urn:btmh:1220${'ab'.repeat(32)}`, 'Este link magnético é só da versão 2 do BitTorrent, que o Friend Cine ainda não lê. Use um link com o identificador btih (xt=urn:btih:…)');
    expect(() => parseMagnet(`magnet:?xt=urn:btmh:1220${'ab'.repeat(32)}`)).toThrow(expect.objectContaining({ status: 400, code: 'VALIDATION' }));
  });

  it('ignora xt de outro tipo quando há um válido e lê dn', () => {
    const r = parseMagnet(`magnet:?xt=urn:sha1:abc&xt=urn:btih:${HEX}&dn=Meu%20Filme&tr=http%3A%2F%2Fx`);
    expect(r).toEqual({ infoHash: HEX, name: 'Meu Filme' });
  });

  it('dn perde controles e corta em 255', () => {
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX}&dn=a%00b%0Ac`).name).toBe('abc');
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX}&dn=${'a'.repeat(300)}`).name).toHaveLength(255);
  });

  it('recusa com o motivo', () => {
    erro('http://x/y', 'O link magnético precisa começar com magnet:?');
    erro('magnet:?dn=x', 'O link magnético não traz o identificador do torrent (xt=urn:btih:…)');
    erro(`magnet:?xt=urn:sha1:${HEX}`, 'O link magnético não traz o identificador do torrent (xt=urn:btih:…)');
    erro('magnet:?xt=urn:btih:xyz', 'O identificador do torrent no link magnético é inválido');
  });
});

describe('sanitizeMagnet', () => {
  it('fica só com xt, dn e os 10 primeiros tr http, https ou udp', () => {
    const trs = Array.from({ length: 12 }, (_, i) => `tr=${encodeURIComponent(`udp://t${i}.example:80/announce`)}`);
    const uri = [
      `magnet:?xt=urn:btih:${HEX.toUpperCase()}`, 'dn=Meu%20Filme', 'ws=http%3A%2F%2Finterno%2Fx', 'xs=http%3A%2F%2Finterno%2Fy', 'as=http%3A%2F%2Finterno%2Fz',
      'x.pe=10.0.0.1%3A80', `tr=${encodeURIComponent('file:///x')}`, 'tr=nao-e-url', ...trs,
    ].join('&');
    const want = [`magnet:?xt=urn:btih:${HEX.toUpperCase()}`, 'dn=Meu%20Filme', ...trs.slice(0, 10)].join('&');
    expect(sanitizeMagnet(uri)).toBe(want);
    expect(sanitizeMagnet(uri)).not.toMatch(/ws=|xs=|as=|x\.pe|file:/);
  });

  it('magnet híbrido: o xt que vai ao motor é o btih, qualquer que seja a ordem', () => {
    const v2 = `xt=urn:btmh:1220${'ab'.repeat(32)}`;
    const v1 = `xt=urn:btih:${HEX}`;
    expect(sanitizeMagnet(`magnet:?${v2}&${v1}`)).toBe(`magnet:?${v1}`);
    expect(sanitizeMagnet(`magnet:?${v1}&${v2}`)).toBe(`magnet:?${v1}`);
  });

  it('sem dn nem tr devolve só o xt', () => {
    expect(sanitizeMagnet(`magnet:?xt=urn:btmh:1220${'a'.repeat(64)}`)).toBe(`magnet:?xt=urn:btmh:1220${'a'.repeat(64)}`);
  });
});
