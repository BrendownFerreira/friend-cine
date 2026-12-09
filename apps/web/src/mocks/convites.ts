// Convites e links de redefinição simulados. Ficam no localStorage (e não na memória do módulo) para que o link criado numa aba
// abra em outra, como o da API real; sem armazenamento valem só nesta carga. Os tokens fixos do auth.ts seguem à parte.
import type { Invite } from '@friend-cine/shared';
import { mockAdmin } from './admin';
import { MockFail } from './torrents';

type Link = {
  id: number; kind: 'invite' | 'reset'; token: string; email: string | null; accountId: number | null; roleId: number | null;
  invitedBy: string; createdAt: string; expiresAt: string; usedAt: string | null; revokedAt: string | null;
};
type Store = { links: Link[] };
const KEY = 'friend-cine:mock-links';
const INVITE_MS = 7 * 86_400_000;
const RESET_MS = 86_400_000;

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
let memory: Store = { links: [] };
function read(): Store {
  try {
    const raw = storage()?.getItem(KEY);
    if (raw) memory = JSON.parse(raw) as Store;
  } catch {
    /* valor ilegível: fica o da memória */
  }
  return memory;
}
function write(next: Store) {
  memory = next;
  try {
    storage()?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* sem armazenamento: vale só nesta carga */
  }
}
/** Volta ao começo, sem convites nem links (os testes partem daqui). */
export function resetMockLinks() {
  write({ links: [] });
}

const usable = (l: Link) => !l.usedAt && !l.revokedAt && new Date(l.expiresAt) > new Date();
const token = () => `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', '');
const nextId = (links: Link[]) => Math.max(0, ...links.map((l) => l.id)) + 1;
const stateOf = (l: Link): Invite['state'] => (l.usedAt ? 'used' : l.revokedAt ? 'revoked' : new Date(l.expiresAt) <= new Date() ? 'expired' : 'pending');

const toInvite = (l: Link): Invite => ({
  id: l.id, email: l.email ?? '', role: l.roleId === null ? null : mockAdmin.roleRef(l.roleId), invitedBy: l.invitedBy, state: stateOf(l),
  expiresAt: l.expiresAt, createdAt: l.createdAt, usedAt: l.usedAt, revokedAt: l.revokedAt,
});
const conflict = (m: string) => new MockFail('CONFLICT', m, 409);

function issue(kind: Link['kind'], by: string, extra: Pick<Link, 'email' | 'accountId' | 'roleId'>) {
  const s = read();
  const at = new Date();
  const same = (l: Link) => l.kind === kind && usable(l) && (kind === 'invite' ? l.email === extra.email : l.accountId === extra.accountId);
  const links = s.links.map((l) => (same(l) ? { ...l, revokedAt: at.toISOString() } : l));
  const link: Link = {
    id: nextId(s.links), kind, token: token(), ...extra, invitedBy: by, createdAt: at.toISOString(),
    expiresAt: new Date(at.getTime() + (kind === 'invite' ? INVITE_MS : RESET_MS)).toISOString(), usedAt: null, revokedAt: null,
  };
  write({ links: [...links, link] });
  return link;
}
const invites = () => read().links.filter((l) => l.kind === 'invite');
const inviteOf = (id: number) => invites().find((l) => l.id === id) ?? (() => { throw new MockFail('NOT_FOUND', 'Convite não encontrado', 404); })();
const emailFree = (email: string) => {
  if (mockAdmin.emailTaken(email) || invites().some((l) => l.email === email && l.usedAt)) throw conflict('Já existe uma conta com esse e-mail');
};

export const mockLinks = {
  listInvites: () => ({ items: invites().sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id).map(toInvite) }),
  createInvite(email: string, roleId: number | undefined, by: string) {
    const role = roleId === undefined ? mockAdmin.userRole() : mockAdmin.roleRef(roleId);
    emailFree(email);
    const l = issue('invite', by, { email, accountId: null, roleId: role.id });
    return { link: toInvite(l), token: l.token, role };
  },
  renewInvite(id: number, by: string) {
    const old = inviteOf(id);
    if (old.usedAt) throw conflict('Este convite já foi usado');
    emailFree(old.email!);
    const l = issue('invite', by, { email: old.email, accountId: null, roleId: old.roleId });
    return { before: toInvite(old), link: toInvite(l), token: l.token };
  },
  revokeInvite(id: number) {
    const l = inviteOf(id);
    if (!usable(l)) throw conflict('Este convite não está pendente');
    write({ links: read().links.map((x) => (x.id === id ? { ...x, revokedAt: new Date().toISOString() } : x)) });
    return { before: toInvite(l), email: l.email! };
  },
  createResetLink(accountId: number, by: string) {
    const l = issue('reset', by, { email: null, accountId, roleId: null });
    return { token: l.token, expiresAt: l.expiresAt };
  },
  /** o convite que vale agora, para conferir e registrar */
  usableInvite: (t: string) => read().links.find((l) => l.kind === 'invite' && l.token === t && usable(l)) ?? null,
  /** o rótulo da conta do link de redefinição que vale agora */
  resetLabelOf(t: string) {
    const l = read().links.find((x) => x.kind === 'reset' && x.token === t && usable(x));
    return l ? mockAdmin.labelOf(l.accountId!) : null;
  },
  use(t: string) {
    write({ links: read().links.map((l) => (l.token === t ? { ...l, usedAt: new Date().toISOString() } : l)) });
  },
};
