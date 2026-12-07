import { describe, expect, it } from 'vitest';
import { forgetPassword, passwordOf, savePassword } from './owner';

// ambiente node: sem localStorage/sessionStorage utilizáveis, vale a memória de reserva
describe('senha guardada no navegador', () => {
  it('guarda, lê e esquece a senha', () => {
    savePassword('s1', '42', 'tab');
    expect(passwordOf('s1')).toBe('42');
    forgetPassword('s1');
    expect(passwordOf('s1')).toBeUndefined();
  });
});
