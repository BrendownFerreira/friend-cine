import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { desenharPng, desenharSvg, ICONES } from './vite.icones.ts';

// lê o PNG que o gerador escreve (um IDAT, RGBA 8 bits, filtro 0) e devolve o pixel pedido
function pixel(png: Buffer, x: number, y: number) {
  const lado = png.readUInt32BE(16);
  const idat = png.indexOf('IDAT');
  const dados = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
  const i = y * (lado * 4 + 1) + 1 + x * 4;
  return { lado, rgba: [...dados.subarray(i, i + 4)] };
}

describe('ícones do app', () => {
  it('PNG comum: quadrado de canto redondo, transparente fora, play âmbar no meio', () => {
    const png = desenharPng(64);
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(pixel(png, 0, 0)).toEqual({ lado: 64, rgba: [0, 0, 0, 0] });
    expect(pixel(png, 36, 32).rgba).toEqual([0xf5, 0xb8, 0x41, 255]);
    expect(pixel(png, 32, 6).rgba).toEqual([0x0a, 0x0e, 0x17, 255]);
  });

  it('maskable e apple-touch-icon não têm transparência no canto', () => {
    expect(pixel(desenharPng(64, { cheio: true, margem: 0.1 }), 0, 0).rgba).toEqual([0x0a, 0x0e, 0x17, 255]);
  });

  it('o SVG usa as mesmas cores e cada arquivo do manifest tem gerador', () => {
    const svg = desenharSvg();
    expect(svg).toContain('#f5b841');
    expect(svg).toContain('#0a0e17');
    expect(Object.keys(ICONES)).toEqual([
      'icones/favicon.svg', 'icones/icone-192.png', 'icones/icone-512.png', 'icones/icone-maskable-512.png', 'icones/apple-touch-icon.png',
    ]);
  });
});
