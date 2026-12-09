import { NewPasswordSchema } from '@friend-cine/shared';

export type PasswordErrors = { current?: string; next?: string; confirm?: string };

/** As regras da troca, na tela, antes de ir ao servidor (o servidor confere de novo). */
export function validatePasswordChange(current: string, next: string, confirm: string): PasswordErrors {
  const errors: PasswordErrors = {};
  if (!current) errors.current = 'Informe a senha atual.';
  const rule = NewPasswordSchema.safeParse(next);
  if (!rule.success) errors.next = rule.error.issues[0]?.message ?? 'Senha inválida.';
  else if (next === current) errors.next = 'A senha nova precisa ser diferente da atual.';
  if (!confirm) errors.confirm = 'Repita a senha nova.';
  else if (confirm !== next) errors.confirm = 'As senhas não são iguais.';
  return errors;
}

/** Erro da API na troca: "senha atual" fica no campo da atual, o resto no da nova. */
export const fieldOfPasswordError = (message: string): 'current' | 'next' => (/atual incorreta/i.test(message) ? 'current' : 'next');

/** Convite e redefinição: senha nova e a repetição, sem senha atual (o servidor confere a regra de novo). */
export function validateNewPassword(password: string, confirm: string): { password?: string; confirm?: string } {
  const errors: { password?: string; confirm?: string } = {};
  const rule = NewPasswordSchema.safeParse(password);
  if (!rule.success) errors.password = rule.error.issues[0]?.message ?? 'Senha inválida.';
  if (!confirm) errors.confirm = 'Repita a senha.';
  else if (confirm !== password) errors.confirm = 'As senhas não são iguais.';
  return errors;
}
