import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password.js';

describe('senha (scrypt)', () => {
  it('o texto guardado traz algoritmo, parâmetros e sal, e nunca a senha', async () => {
    const h = await hashPassword('minha-senha');
    expect(h).toMatch(/^scrypt\$32768\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(h).not.toContain('minha-senha');
    expect(await hashPassword('minha-senha')).not.toBe(h); // sal novo a cada vez
  });

  it('confere a certa e recusa a errada', async () => {
    const h = await hashPassword('minha-senha');
    expect(await verifyPassword('minha-senha', h)).toBe(true);
    expect(await verifyPassword('minha-senhA', h)).toBe(false);
    expect(await verifyPassword('', h)).toBe(false);
  });

  it('texto fora do formato ou adulterado é só falso, sem lançar', async () => {
    const h = await hashPassword('x');
    for (const ruim of ['', 'x', 'bcrypt$1$2$3$a$b', h.replace('$32768$', '$1000$'), h.replace('$32768$', '$99999999$'), `${h}$extra`, h.split('$').slice(0, 5).join('$')])
      expect(await verifyPassword('x', ruim)).toBe(false);
  });
});
