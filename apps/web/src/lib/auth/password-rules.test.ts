import { describe, expect, it } from 'vitest';
import { fieldOfPasswordError, validateNewPassword, validatePasswordChange } from './password-rules';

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

describe('regras da senha nova (convite e redefinição, sem senha atual)', () => {
  it('senha boa e repetida não tem erro', () => {
    expect(validateNewPassword('uma-senha-boa', 'uma-senha-boa')).toEqual({});
  });
  it('recusa senha curta ou "admin", e pede a repetição', () => {
    expect(validateNewPassword('curta', 'curta').password).toMatch(/ao menos 8/);
    expect(validateNewPassword('admin', 'admin').password).toBeDefined();
    expect(validateNewPassword('uma-senha-boa', '').confirm).toBe('Repita a senha.');
  });
  it('senhas diferentes: a mensagem fica na repetição e a senha em si não é acusada', () => {
    expect(validateNewPassword('uma-senha-boa', 'outra-senha-boa')).toEqual({ confirm: 'As senhas não são iguais.' });
  });
});
