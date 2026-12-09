import type { Invite, InviteState, SessionAccount } from '@friend-cine/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicUrl } from '../auth/actor';
import { INVITE_STATE_LABEL, canChooseRole, inviteActions, inviteLink, resetLink } from './invites';

const convite = (state: InviteState): Invite => ({
  id: 1, email: 'ana@exemplo.com', role: { id: 2, slug: 'user', name: 'Usuário' }, invitedBy: 'Administrador', state,
  expiresAt: '2026-12-16T10:00:00.000Z', createdAt: '2026-12-09T10:00:00.000Z', usedAt: null, revokedAt: null,
});
const conta = (permissions: SessionAccount['permissions']): SessionAccount => ({
  id: 1, username: 'a', email: null, displayName: 'A', role: { id: 1, slug: 'r', name: 'R' }, permissions, mustChangePassword: false,
});

afterEach(() => {
  vi.unstubAllGlobals();
  publicUrl.set(null);
});

describe('convites no /admin', () => {
  it('links: convite e redefinição saem com a origem da aba, o token no fragmento', () => {
    vi.stubGlobal('location', { origin: 'http://192.168.2.14:4000' });
    expect(inviteLink('abc')).toBe('http://192.168.2.14:4000/convite#abc');
    expect(resetLink('abc')).toBe('http://192.168.2.14:4000/redefinir#abc');
  });
  it('links: com o publicUrl da API, ele troca a origem da aba e o token segue no fragmento, nunca na query', () => {
    vi.stubGlobal('location', { origin: 'http://192.168.2.14:4000' });
    publicUrl.set('https://cine.exemplo.com');
    for (const [link, caminho] of [[inviteLink('abc'), '/convite'], [resetLink('abc'), '/redefinir']] as const) {
      expect(link).toBe(`https://cine.exemplo.com${caminho}#abc`);
      const u = new URL(link);
      expect([u.search, u.hash]).toEqual(['', '#abc']);
    }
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
