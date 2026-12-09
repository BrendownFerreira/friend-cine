// Contas, cargos, sessões e configurações simulados, com as regras principais da API: sempre sobra uma conta ligada com
// accounts.manage, a conta logada (id 1, a do auth.ts) não se desliga nem repõe a própria senha, cargo de sistema não se
// renomeia nem se apaga, o admin tem todas as permissões e cargo em uso não se apaga.
import { PERMISSIONS, SETTINGS, accountLabel, type Account, type OpenSession, type Permission, type Role, type Setting } from '@friend-cine/shared';
import { MockFail } from './torrents';

const ME = 1;
const ME_SESSION = 1;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

type MockRole = Omit<Role, 'accountCount'>;
type MockAccount = Omit<Account, 'role'> & { roleId: number };
type MockSession = Omit<OpenSession, 'account' | 'current'> & { accountId: number };

let roles: MockRole[];
let accounts: MockAccount[];
let sessions: MockSession[];
let settings: Map<string, { value: unknown; updatedAt: string; updatedBy: string }>;

/** Volta aos dados iniciais (os testes partem daqui). */
export function resetMockAdmin() {
  roles = [
    { id: 1, slug: 'admin', name: 'Administrador', system: true, permissions: [...PERMISSIONS] },
    { id: 2, slug: 'user', name: 'Usuário', system: true, permissions: [] },
    { id: 3, slug: 'curadoria', name: 'Curadoria', system: false, permissions: ['catalog.write', 'incoming.manage', 'media.manage', 'collections.manage'] },
  ];
  const conta = (id: number, username: string, displayName: string, roleId: number, extra: Partial<MockAccount> = {}): MockAccount => ({
    id, username, email: null, displayName, roleId, mustChangePassword: false, disabledAt: null, lastLoginAt: ago(id * 90), createdAt: ago(60 * 24 * 30), ...extra,
  });
  accounts = [
    conta(1, 'admin', 'Administrador', 1),
    conta(2, 'bia', 'Bia', 3, { email: 'bia@exemplo.com' }),
    conta(3, 'caio', 'Caio', 3, { mustChangePassword: true, lastLoginAt: null }),
    conta(4, 'davi', 'Davi', 3, { disabledAt: ago(60 * 24 * 3) }),
  ];
  const sessao = (id: number, accountId: number, ip: string, userAgent: string, seen: number): MockSession => ({
    id, accountId, ip, userAgent, createdAt: ago(seen + 600), lastSeenAt: ago(seen), expiresAt: later(29),
  });
  sessions = [
    sessao(ME_SESSION, ME, '192.168.2.10', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36', 0),
    sessao(2, ME, '203.0.113.7', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 Safari/604.1', 180),
    sessao(3, 2, '198.51.100.20', 'Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0', 45),
  ];
  settings = new Map();
}
resetMockAdmin();

const fail = (code: 'NOT_FOUND' | 'CONFLICT' | 'VALIDATION', message: string) => new MockFail(code, message, code === 'NOT_FOUND' ? 404 : code === 'CONFLICT' ? 409 : 400);
const nextId = (list: { id: number }[]) => Math.max(0, ...list.map((i) => i.id)) + 1;
const roleOf = (id: number) => roles.find((r) => r.id === id) ?? (() => { throw fail('NOT_FOUND', 'Cargo não encontrado'); })();
const accountOf = (id: number) => accounts.find((a) => a.id === id) ?? (() => { throw fail('NOT_FOUND', 'Conta não encontrada'); })();
const ordered = (list: readonly Permission[]) => PERMISSIONS.filter((p) => list.includes(p));

const toAccount = ({ roleId, ...a }: MockAccount): Account => {
  const r = roleOf(roleId);
  return structuredClone({ ...a, role: { id: r.id, slug: r.slug, name: r.name } });
};
const toRole = (r: MockRole): Role => structuredClone({ ...r, accountCount: accounts.filter((a) => a.roleId === r.id).length });

/** Aplica a mudança só se depois dela ainda sobrar uma conta ligada com accounts.manage. */
function keepManager(apply: () => void) {
  const snapshot = structuredClone({ roles, accounts });
  apply();
  if (!accounts.some((a) => !a.disabledAt && roleOf(a.roleId).permissions.includes('accounts.manage'))) {
    ({ roles, accounts } = snapshot);
    throw fail('CONFLICT', 'Precisa sobrar ao menos uma conta ligada com a permissão de gerenciar contas');
  }
}
const endSessionsOf = (accountId: number, except?: number) => {
  const before = sessions.length;
  sessions = sessions.filter((s) => s.accountId !== accountId || s.id === except);
  return before - sessions.length;
};
const slugOf = (name: string) => {
  const base = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cargo';
  let slug = base;
  for (let n = 2; roles.some((r) => r.slug === slug); n++) slug = `${base}-${n}`;
  return slug;
};

export const mockAdmin = {
  listAccounts: () => ({ items: [...accounts].sort((a, b) => accountLabel(a).localeCompare(accountLabel(b))).map(toAccount) }),
  createAccount(b: { username: string; displayName?: string; roleId: number }) {
    if (accounts.some((a) => a.username === b.username)) throw fail('CONFLICT', 'Já existe uma conta com esse usuário');
    roleOf(b.roleId);
    const a: MockAccount = {
      id: nextId(accounts), username: b.username, email: null, displayName: b.displayName ?? b.username, roleId: b.roleId,
      mustChangePassword: true, disabledAt: null, lastLoginAt: null, createdAt: new Date().toISOString(),
    };
    accounts.push(a);
    return toAccount(a);
  },
  /** `what`: para o resumo da atividade */
  updateAccount(id: number, b: { displayName?: string; roleId?: number; disabled?: boolean; email?: string }) {
    if (b.email !== undefined && accounts.some((a) => a.id !== id && a.email === b.email)) throw fail('CONFLICT', 'Já existe uma conta com esse e-mail');
    if (b.disabled && id === ME) throw fail('CONFLICT', 'A sua própria conta não pode ser desligada');
    const before = accountOf(id);
    if (b.roleId !== undefined) roleOf(b.roleId);
    const off = b.disabled === true && !before.disabledAt;
    const on = b.disabled === false && !!before.disabledAt;
    keepManager(() => {
      const a = accountOf(id);
      Object.assign(a, { ...(b.displayName !== undefined && { displayName: b.displayName }), ...(b.roleId !== undefined && { roleId: b.roleId }), ...(b.email !== undefined && { email: b.email }) });
      if (off) a.disabledAt = new Date().toISOString();
      if (on) a.disabledAt = null;
    });
    if (off) endSessionsOf(id);
    return { account: toAccount(accountOf(id)), what: off ? 'desligada' : on ? 'ligada' : 'editada' };
  },
  resetPassword(id: number) {
    if (id === ME) throw fail('CONFLICT', 'Para a sua conta, use "Trocar senha"');
    const a = accountOf(id);
    a.mustChangePassword = true;
    endSessionsOf(id);
    return toAccount(a);
  },
  endAccountSessions(id: number) {
    const a = accountOf(id);
    return { account: toAccount(a), count: endSessionsOf(id, id === ME ? ME_SESSION : undefined) };
  },

  /** para os convites: o cargo como a lista de convites o mostra, o cargo Usuário e se o e-mail já é de uma conta */
  roleRef: (id: number) => {
    const r = roleOf(id);
    return { id: r.id, slug: r.slug, name: r.name };
  },
  userRole: () => {
    const r = roles.find((x) => x.slug === 'user')!;
    return { id: r.id, slug: r.slug, name: r.name };
  },
  emailTaken: (email: string) => accounts.some((a) => a.email === email),
  labelOf: (id: number) => accountLabel(accountOf(id)),

  listRoles: () => ({ items: roles.map(toRole) }),
  createRole(b: { name: string; permissions: Permission[] }) {
    const r: MockRole = { id: nextId(roles), slug: slugOf(b.name), name: b.name, system: false, permissions: ordered(b.permissions) };
    roles.push(r);
    return toRole(r);
  },
  updateRole(id: number, b: { name?: string; permissions?: Permission[] }) {
    const before = roleOf(id);
    if (before.system && b.name !== undefined && b.name !== before.name) throw fail('CONFLICT', 'Cargo de sistema não se renomeia');
    if (before.slug === 'admin' && b.permissions && PERMISSIONS.some((p) => !b.permissions!.includes(p))) throw fail('CONFLICT', 'O cargo admin tem sempre todas as permissões');
    keepManager(() => {
      const r = roleOf(id);
      if (b.name !== undefined) r.name = b.name;
      if (b.permissions) r.permissions = ordered(b.permissions);
    });
    return toRole(roleOf(id));
  },
  deleteRole(id: number) {
    const r = toRole(roleOf(id));
    if (r.system) throw fail('CONFLICT', 'Cargo de sistema não se apaga');
    if (r.accountCount > 0) throw fail('CONFLICT', `Cargo em uso por ${r.accountCount} ${r.accountCount === 1 ? 'conta' : 'contas'}`);
    roles = roles.filter((x) => x.id !== id);
    return r;
  },

  listSessions: () => ({
    items: [...sessions].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).map(({ accountId, ...s }): OpenSession => {
      const a = accountOf(accountId);
      return { ...s, account: { id: a.id, username: a.username, email: a.email, displayName: a.displayName }, current: s.id === ME_SESSION };
    }),
  }),
  isCurrentSession: (id: number) => id === ME_SESSION,
  endSession(id: number) {
    const s = sessions.find((x) => x.id === id);
    if (!s) throw fail('NOT_FOUND', 'Sessão não encontrada');
    sessions = sessions.filter((x) => x !== s);
    return accountLabel(accountOf(s.accountId));
  },

  listSettings: () => ({ items: Object.keys(SETTINGS).map(settingOf) }),
  updateSetting(key: string, value: unknown, by: string) {
    const def = Object.hasOwn(SETTINGS, key) ? SETTINGS[key] : undefined;
    if (!def) throw fail('NOT_FOUND', 'Configuração desconhecida');
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) throw fail('VALIDATION', 'Valor inválido para esta configuração');
    settings.set(key, { value: parsed.data, updatedAt: new Date().toISOString(), updatedBy: by });
    return settingOf(key);
  },
};

function settingOf(key: string): Setting {
  const def = SETTINGS[key]!;
  const row = settings.get(key);
  return { key, description: def.description, value: row ? row.value : def.default, defaultValue: def.default, updatedAt: row?.updatedAt ?? null, updatedBy: row?.updatedBy ?? null };
}
