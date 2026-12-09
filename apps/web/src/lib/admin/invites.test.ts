import type { Invite, InviteState, SessionAccount } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { INVITE_STATE_LABEL, canChooseRole, inviteActions, inviteLink, resetLink } from './invites';

const convite = (state: InviteState): Invite => ({
  id: 1, email: 'ana@exemplo.com', role: { id: 2, slug: 'user', name: 'Usuário' }, invitedBy: 'Administrador', state,
  expiresAt: '2026-12-16T10:00:00.000Z', createdAt: '2026-12-09T10:00:00.000Z', usedAt: null, revokedAt: null,
});
const conta = (permissions: SessionAccount['permissions']): SessionAccount => ({
  id: 1, username: 'a', email: null, displayName: 'A', role: { id: 1, slug: 'r', name: 'R' }, permissions, mustChangePassword: false,
});

describe('convites no /admin', () => {
  it('links: convite e redefinição com o token no fragmento', () => {
    expect(inviteLink('http://192.168.2.14:4000', 'abc')).toBe('http://192.168.2.14:4000/convite#abc');
    expect(resetLink('https://x.trycloudflare.com', 'abc')).toBe('https://x.trycloudflare.com/redefinir#abc');
  });
  it('ações por estado: pendente revoga e gera de novo; vencido e revogado só geram; usado nada', () => {
    expect(inviteActions(convite('pending'))).toEqual(['revoke', 'renew']);
    expect(inviteActions(convite('expired'))).toEqual(['renew']);
    expect(inviteActions(convite('revoked'))).toEqual(['renew']);
    expect(inviteActions(convite('used'))).toEqual([]);
  });
  it('rótulos dos estados e quem escolhe o cargo', () => {
    expect(INVITE_STATE_LABEL).toEqual({ pending: 'Pendente', used: 'Usado', expired: 'Vencido', revoked: 'Revogado' });
    expect(canChooseRole(conta(['invites.manage']))).toBe(false);
    expect(canChooseRole(conta(['invites.manage', 'accounts.manage']))).toBe(true);
    expect(canChooseRole(null)).toBe(false);
  });
});
