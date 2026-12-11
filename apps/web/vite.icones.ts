// Ícones do app (favicon, tela inicial do celular, manifest) desenhados em código, sem dependência de imagem.
// O plugin grava em static/icones/ (fora do git) ao subir o dev e no build: mudou o desenho, mudam todos.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { Plugin } from 'vite';

type Cor = readonly [number, number, number, number];
const FUNDO: Cor = [0x0a, 0x0e, 0x17, 255]; // --bg
const ACENTO: Cor = [0xf5, 0xb8, 0x41, 255]; // --accent
const AMIGO: Cor = [0xa4, 0xab, 0xbd, 255]; // --muted: o segundo "play", de quem assiste junto

// Desenho numa caixa 0..1: dois triângulos de play, o de trás menor e acima à esquerda (na horizontal leria como "avançar").
const TRAS: [number, number][] = [[0.2, 0.18], [0.2, 0.54], [0.5, 0.36]];
const FRENTE: [number, number][] = [[0.38, 0.3], [0.38, 0.82], [0.8, 0.56]];
const RAIO = 0.22; // canto do quadrado no ícone comum

function dentroTriangulo(x: number, y: number, t: [number, number][]) {
  const [a, b, c] = t as [[number, number], [number, number], [number, number]];
  const s = (p: [number, number], q: [number, number]) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

function dentroQuadradoRedondo(x: number, y: number, r: number) {
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** Cor do ponto (0..1). `margem` encolhe o desenho (zona segura do ícone maskable); `cheio` pinta o quadrado inteiro. */
function corEm(x: number, y: number, cheio: boolean, margem: number): Cor | null {
  if (!cheio && !dentroQuadradoRedondo(x, y, RAIO)) return null;
  const u = (x - margem) / (1 - 2 * margem), v = (y - margem) / (1 - 2 * margem);
  if (dentroTriangulo(u, v, FRENTE)) return ACENTO;
  if (dentroTriangulo(u, v, TRAS)) return AMIGO;
  return FUNDO;
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf: Buffer) => {
  let c = -1;
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function bloco(tipo: string, dados: Buffer) {
  const t = Buffer.from(tipo, 'ascii');
  const tam = Buffer.alloc(4), crc = Buffer.alloc(4);
  tam.writeUInt32BE(dados.length);
  crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
  return Buffer.concat([tam, t, dados, crc]);
}

/** PNG RGBA de `lado` px, com 4×4 amostras por pixel para a borda não serrilhar. */
export function desenharPng(lado: number, { cheio = false, margem = 0 } = {}): Buffer {
  const N = 4;
  const linhas = Buffer.alloc((lado * 4 + 1) * lado);
  for (let py = 0; py < lado; py++) {
    const base = py * (lado * 4 + 1);
    linhas[base] = 0; // filtro "nenhum"
    for (let px = 0; px < lado; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < N; sy++)
        for (let sx = 0; sx < N; sx++) {
          const cor = corEm((px + (sx + 0.5) / N) / lado, (py + (sy + 0.5) / N) / lado, cheio, margem);
          if (!cor) continue;
          r += cor[0]; g += cor[1]; b += cor[2]; a += cor[3];
        }
      const n = N * N, i = base + 1 + px * 4;
      // cor média só das amostras pintadas (alfa pré-multiplicado desfeito), alfa pela cobertura
      const pintadas = a / 255;
      linhas[i] = pintadas ? Math.round(r / pintadas) : 0;
      linhas[i + 1] = pintadas ? Math.round(g / pintadas) : 0;
      linhas[i + 2] = pintadas ? Math.round(b / pintadas) : 0;
      linhas[i + 3] = Math.round(a / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lado, 0);
  ihdr.writeUInt32BE(lado, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8 bits, RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco('IHDR', ihdr), bloco('IDAT', deflateSync(linhas, { level: 9 })), bloco('IEND', Buffer.alloc(0)),
  ]);
}

/** ICO com uma entrada PNG para cada tamanho usado pelo navegador. */
export function desenharIco(): Buffer {
  const sizes = [16, 32, 48];
  const images = sizes.map((size) => desenharPng(size));
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  images.forEach((png, index) => {
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] = sizes[index]!;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([directory, ...images]);
}

const hex = (c: Cor) => `#${c.slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`;
const pontos = (t: [number, number][]) => t.map(([x, y]) => `${x * 100},${y * 100}`).join(' ');
/** O mesmo desenho em SVG, para o favicon. */
export function desenharSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="${RAIO * 100}" fill="${hex(FUNDO)}"/><polygon points="${pontos(TRAS)}" fill="${hex(AMIGO)}"/><polygon points="${pontos(FRENTE)}" fill="${hex(ACENTO)}"/></svg>\n`;
}

/** Arquivos que o manifest e o app.html citam (caminhos relativos a static/). */
export const ICONES = {
  'icones/favicon.ico': () => desenharIco(),
  'icones/favicon.svg': () => desenharSvg(),
  'icones/icone-192.png': () => desenharPng(192),
  'icones/icone-512.png': () => desenharPng(512),
  // maskable: o sistema recorta em círculo ou gota; o desenho fica dentro dos 80% centrais
  'icones/icone-maskable-512.png': () => desenharPng(512, { cheio: true, margem: 0.1 }),
  // iOS arredonda sozinho e não aceita transparência
  'icones/apple-touch-icon.png': () => desenharPng(180, { cheio: true, margem: 0.04 }),
} as const;

export function gravarIcones(pastaStatic: string) {
  mkdirSync(join(pastaStatic, 'icones'), { recursive: true });
  for (const [nome, gerar] of Object.entries(ICONES)) writeFileSync(join(pastaStatic, nome), gerar());
}

export function iconesPlugin(pastaStatic: string): Plugin {
  return { name: 'friend-cine-icones', buildStart: () => gravarIcones(pastaStatic) };
}
