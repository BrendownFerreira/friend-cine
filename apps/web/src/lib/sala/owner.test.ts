// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetPassword, passwordOf, savePassword } from './owner';

const KEY = 'friend-cine:senha:s1';

describe('senha guardada no navegador', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    forgetPassword('s1');
  });

  it("'browser' guarda no localStorage", () => {
    savePassword('s1', '42', 'browser');
    expect(localStorage.getItem(KEY)).toBe('42');
    expect(passwordOf('s1')).toBe('42');
  });

  it("'tab' guarda só no sessionStorage", () => {
    savePassword('s1', '007', 'tab');
    expect(sessionStorage.getItem(KEY)).toBe('007');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(passwordOf('s1')).toBe('007');
  });

  it('esquecer apaga dos dois armazenamentos', () => {
    savePassword('s1', '1', 'browser');
    savePassword('s1', '2', 'tab');
    forgetPassword('s1');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(passwordOf('s1')).toBeUndefined();
  });
});
