import type { Invite, InviteState, SessionAccount } from '@friend-cine/shared';
import { hasPermission, publicOrigin } from '../auth/actor';

/** Os links levam o token no fragmento (`#`), que o navegador não manda ao servidor; a origem é o endereço público da API ou, sem ele, a da aba de quem gera. */
export const inviteLink = (token: string) => `${publicOrigin()}/convite#${token}`;
export const resetLink = (token: string) => `${publicOrigin()}/redefinir#${token}`;

export const INVITE_STATE_LABEL: Record<InviteState, string> = { pending: 'Pendente', used: 'Usado', expired: 'Vencido', revoked: 'Revogado' };

/** O que a lista oferece por convite: o pendente revoga e gera de novo; vencido e revogado só geram de novo; o usado já virou conta. */
export const inviteActions = (i: Invite): ('revoke' | 'renew')[] => (i.state === 'pending' ? ['revoke', 'renew'] : i.state === 'used' ? [] : ['renew']);

/** Escolher o cargo do convite pede `accounts.manage` (a permissão de `GET /roles`); sem ela, o convite vai para o Usuário. */
export const canChooseRole = (a: SessionAccount | null | undefined): boolean => hasPermission(a, 'accounts.manage');
