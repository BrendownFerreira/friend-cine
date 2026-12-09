import { describe, expect, it } from 'vitest';
import { EmailSchema, PERMISSIONS, SETTINGS, accountLabel, routes } from '../src/index.js';

describe('contratos dos cadastros da administração', () => {
  it('caminhos e métodos', () => {
    const r = (name: keyof typeof routes) => `${routes[name].method} ${routes[name].path}`;
    expect([
      r('listAccounts'), r('createAccount'), r('updateAccount'), r('resetAccountPassword'), r('endAccountSessions'),
      r('listRoles'), r('createRole'), r('updateRole'), r('deleteRole'), r('listSessions'), r('endSession'), r('listSettings'), r('updateSetting'),
    ]).toEqual([
      'GET /api/v1/accounts', 'POST /api/v1/accounts', 'PATCH /api/v1/accounts/:id', 'POST /api/v1/accounts/:id/password', 'DELETE /api/v1/accounts/:id/sessions',
      'GET /api/v1/roles', 'POST /api/v1/roles', 'PATCH /api/v1/roles/:id', 'DELETE /api/v1/roles/:id', 'GET /api/v1/sessions', 'DELETE /api/v1/sessions/:id',
      'GET /api/v1/settings', 'PATCH /api/v1/settings/:key',
    ]);
  });

  it('usuário: minúsculo, de 1 a 32, só letras, números, ponto, traço e sublinhado', () => {
    const b = routes.createAccount.body;
    const conta = (username: string) => b.safeParse({ username, password: 'senha-boa-1', roleId: 1 });
    for (const ok of ['ana', 'a', 'ana.souza', 'ana_2', 'a-b', 'x'.repeat(32)]) expect(conta(ok).success, ok).toBe(true);
    for (const ruim of ['', 'x'.repeat(33), 'ana souza', 'ána', 'ana@x', 'ana/b']) expect(conta(ruim).success, ruim).toBe(false);
    // maiúscula vira minúscula, como no login
    expect(conta(' Ana ').data?.username).toBe('ana');
  });

  it('senha com mínimo de 8 e nunca a padrão; nome mostrado até 32', () => {
    const b = routes.createAccount.body;
    expect(b.safeParse({ username: 'ana', password: '1234567', roleId: 1 }).success).toBe(false);
    expect(b.safeParse({ username: 'ana', password: 'admin', roleId: 1 }).success).toBe(false);
    expect(b.safeParse({ username: 'ana', displayName: 'x'.repeat(33), password: 'senha-boa-1', roleId: 1 }).success).toBe(false);
    expect(routes.resetAccountPassword.body.safeParse({ password: '1234567' }).success).toBe(false);
    expect(routes.resetAccountPassword.body.safeParse({ password: '12345678' }).success).toBe(true);
  });

  it('permissão fora da lista do código é recusada', () => {
    expect(routes.createRole.body.safeParse({ name: 'Curador', permissions: ['catalog.write'] }).success).toBe(true);
    expect(routes.createRole.body.safeParse({ name: 'Curador', permissions: ['catalog.delete'] }).success).toBe(false);
    expect(routes.updateRole.body.safeParse({ permissions: [...PERMISSIONS] }).success).toBe(true);
    expect(routes.updateRole.body.safeParse({ permissions: ['root'] }).success).toBe(false);
  });

  it('a sessão listada não tem campo de token', () => {
    expect(Object.keys(routes.listSessions.response.shape.items.element.shape).sort()).toEqual(
      ['account', 'createdAt', 'current', 'expiresAt', 'id', 'ip', 'lastSeenAt', 'userAgent'],
    );
  });

  it('caminhos e métodos dos convites e da redefinição', () => {
    const r = (name: keyof typeof routes) => `${routes[name].method} ${routes[name].path}`;
    expect([r('listInvites'), r('createInvite'), r('revokeInvite'), r('renewInvite'), r('createResetLink'), r('inviteCheck'), r('authRegister'), r('resetCheck'), r('authReset')]).toEqual([
      'GET /api/v1/invites', 'POST /api/v1/invites', 'DELETE /api/v1/invites/:id', 'POST /api/v1/invites/:id/renew', 'POST /api/v1/accounts/:id/reset-link',
      'POST /api/v1/auth/invite/check', 'POST /api/v1/auth/register', 'POST /api/v1/auth/reset/check', 'POST /api/v1/auth/reset',
    ]);
  });

  it('o convite listado não tem campo de token', () => {
    expect(Object.keys(routes.listInvites.response.shape.items.element.shape).sort()).toEqual(['createdAt', 'email', 'expiresAt', 'id', 'invitedBy', 'revokedAt', 'role', 'state', 'usedAt']);
  });

  it('e-mail: espaços e maiúsculas viram minúsculo; sem acento e até 254', () => {
    expect(EmailSchema.parse(' Ana@Exemplo.COM ')).toBe('ana@exemplo.com');
    for (const ruim of ['', 'ana', 'josé@x.com', `${'a'.repeat(250)}@x.com`]) expect(EmailSchema.safeParse(ruim).success, ruim).toBe(false);
  });

  it('rótulo da conta: o usuário, senão o e-mail', () => {
    expect(accountLabel({ username: 'admin', email: 'a@x.com' })).toBe('admin');
    expect(accountLabel({ username: null, email: 'a@x.com' })).toBe('a@x.com');
  });

  it('cada configuração do registro tem descrição e um padrão que passa no próprio schema', () => {
    for (const [key, def] of Object.entries(SETTINGS)) {
      expect(def.description, key).not.toBe('');
      expect(def.schema.safeParse(def.default).success, key).toBe(true);
    }
  });
});
