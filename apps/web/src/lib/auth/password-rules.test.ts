import { describe, expect, it } from 'vitest';
import { fieldOfPasswordError, validatePasswordChange } from './password-rules';

describe('regras da troca de senha', () => {
  it('senha boa não tem erro', () => {
    expect(validatePasswordChange('admin', 'uma-senha-boa', 'uma-senha-boa')).toEqual({});
  });
  it('recusa menos de 8, "admin" (em qualquer caixa) e igual à atual', () => {
    expect(validatePasswordChange('x', 'curta', 'curta').next).toMatch(/ao menos 8/);
    expect(validatePasswordChange('x', 'ADMIN', 'ADMIN').next).toMatch(/ao menos 8|diferente da padrão/);
    expect(validatePasswordChange('x', 'admin', 'admin').next).toBeDefined();
    expect(validatePasswordChange('senha-antiga-1', 'senha-antiga-1', 'senha-antiga-1').next).toMatch(/diferente da atual/);
  });
  it('pede a atual e a confirmação igual', () => {
    expect(validatePasswordChange('', 'uma-senha-boa', 'uma-senha-boa').current).toBeDefined();
    expect(validatePasswordChange('x', 'uma-senha-boa', '').confirm).toBeDefined();
    expect(validatePasswordChange('x', 'uma-senha-boa', 'outra-senha-boa').confirm).toMatch(/não são iguais/);
  });
  it('erro da API: atual incorreta no campo da atual, o resto no da nova', () => {
    expect(fieldOfPasswordError('Senha atual incorreta')).toBe('current');
    expect(fieldOfPasswordError('A senha nova precisa ser diferente da atual')).toBe('next');
  });
});
