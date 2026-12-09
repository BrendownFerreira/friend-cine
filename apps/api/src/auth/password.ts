import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const scrypt = (plain: string, salt: Buffer, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(plain, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))));

// N=2^15 com r=8 usa 32 MiB, no limite do maxmem padrão do Node: o teto vai junto, com folga
const N = 32768;
const R = 8;
const P = 1;
const KEYLEN = 64;
const maxmem = (n: number, r: number) => 256 * n * r;

/** `scrypt$N$r$p$sal$hash` (base64url): sal e parâmetros no próprio texto, para subir o custo depois sem invalidar os antigos. */
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(plain, salt, KEYLEN, { N, r: R, p: P, maxmem: maxmem(N, R) });
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

/** Compara em tempo constante; texto guardado fora do formato (ou com parâmetros absurdos) é só `false`. */
export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash, ...resto] = stored.split('$');
  if (alg !== 'scrypt' || resto.length || !salt || !hash) return false;
  const [cn, cr, cp] = [Number(n), Number(r), Number(p)];
  if (![cn, cr, cp].every(Number.isSafeInteger) || cn < 2 || cn > 2 ** 18 || cr < 1 || cr > 32 || cp < 1 || cp > 16) return false;
  const expected = Buffer.from(hash, 'base64url');
  if (expected.length < 16) return false;
  try {
    const key = await scrypt(plain, Buffer.from(salt, 'base64url'), expected.length, { N: cn, r: cr, p: cp, maxmem: maxmem(cn, cr) });
    return timingSafeEqual(key, expected);
  } catch {
    return false; // N que não é potência de 2, por exemplo
  }
}
