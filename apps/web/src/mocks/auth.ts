// Sessão simulada. Por padrão há um admin logado; `?sem-sessao` na URL de carga simula o visitante, `?com-sessao` volta ao padrão.
// O estado fica no sessionStorage: navegar dentro do app (o parâmetro some da URL) ou recarregar não muda a escolha.
// Três contas: a admin (todas as permissões), a convidada, que nasce do registro por um convite (o `convite-simulado` ou um criado em
// /admin/convites) e não tem permissão nenhuma, e a convidadora, que só tem `invites.manage` (`?como-convidador` na URL de carga).
import { PERMISSIONS, type MySession, type SessionAccount } from '@friend-cine/shared';
import { mockLinks } from './convites';

type Who = 'admin' | 'guest' | 'inviter';
type State = { logged: boolean; password: string; who: Who; names: Record<Who, string>; guestEmail: string; guestPassword: string | null; usedTokens: string[]; endedSessions: number[] };
const GUEST_EMAIL = 'convidado@exemplo.com';
/** token simulado → o que vale. Qualquer outro, e os já usados, dão a resposta de inválido. */
export const MOCK_TOKENS = { invite: 'convite-simulado', reset: 'redefinir-simulado', resetLabel: 'bia' } as const;
const KEY = 'friend-cine:mock-sessao';
const FIRST_PASSWORD = 'admin'; // a conta padrão da API real: o primeiro login obriga a trocar
const BASE: Omit<State, 'logged' | 'password'> = { who: 'admin', names: { admin: 'Administrador', guest: 'convidado', inviter: 'Convidadora' }, guestEmail: GUEST_EMAIL, guestPassword: null, usedTokens: [], endedSessions: [] };
const DEFAULT: State = { ...BASE, logged: true, password: 'senha-simulada-1' };
const VISITOR: State = { ...BASE, logged: false, password: FIRST_PASSWORD };

const store = (): Storage | null => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};
let memory: State | null = null;

function read(): State {
  if (memory) return memory;
  try {
    const raw = store()?.getItem(KEY);
    if (raw) return (memory = { ...DEFAULT, ...(JSON.parse(raw) as Partial<State>) });
  } catch {
    /* valor ilegível: volta ao padrão */
  }
  return (memory = { ...DEFAULT });
}
function write(next: State) {
  memory = next;
  try {
    store()?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* sem armazenamento: vale só nesta carga */
  }
}

// a escolha da URL vale uma vez por carga da página
const search = new URLSearchParams(globalThis.location?.search ?? '');
if (search.has('sem-sessao')) write({ ...VISITOR });
else if (search.has('com-sessao')) write({ ...DEFAULT });
else if (search.has('como-convidador')) write({ ...DEFAULT, who: 'inviter' });

const account = (s: State): SessionAccount =>
  s.who === 'inviter'
    ? { id: 5, username: null, email: 'convites@exemplo.com', displayName: s.names.inviter, role: { id: 4, slug: 'convites', name: 'Convites' }, permissions: ['invites.manage'], mustChangePassword: false }
    : s.who === 'guest'
    ? { id: 2, username: null, email: s.guestEmail, displayName: s.names.guest, role: { id: 2, slug: 'user', name: 'Usuário' }, permissions: [], mustChangePassword: false }
    : {
        id: 1, username: 'admin', email: null, displayName: s.names.admin, role: { id: 1, slug: 'admin', name: 'Administrador' },
        permissions: [...PERMISSIONS], mustChangePassword: s.password === FIRST_PASSWORD,
      };

// duas sessões por conta: a atual e um celular que a pessoa pode encerrar
const AGO = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const SESSIONS: Record<Exclude<Who, 'inviter'>, { id: number; userAgent: string; ip: string; ago: number; seen: number }[]> = {
  admin: [
    { id: 11, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36', ip: '192.168.2.20', ago: 90, seen: 0 },
    { id: 12, userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0', ip: '192.168.2.31', ago: 60 * 24 * 3, seen: 55 },
  ],
  guest: [
    { id: 21, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36', ip: '192.168.2.20', ago: 5, seen: 0 },
    { id: 22, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', ip: '192.168.2.44', ago: 60 * 30, seen: 60 * 2 },
  ],
};

const sessionsOf = (w: Who) => SESSIONS[w === 'inviter' ? 'guest' : w];

export const mockAuth = {
  me: () => ({ account: read().logged ? account(read()) : null, mail: false, publicUrl: null }),
  /** volta ao visitante com a senha padrão (os testes partem daqui) */
  reset: () => write({ ...VISITOR }),
  logged: () => read().logged,
  /** entra como esta conta, sem senha (os testes e o `?como-convidador`) */
  actAs: (who: Who) => write({ ...read(), logged: true, who }),
  can: (permission: string) => !!mockAuth.me().account?.permissions.some((p) => p === permission),
  mustChange: () => read().logged && read().who === 'admin' && read().password === FIRST_PASSWORD,
  login(username: string, password: string) {
    const s = read();
    const user = username.trim().toLowerCase();
    // usuário "limite" simula o bloqueio por tentativas
    if (user === 'limite') return { status: 429 as const };
    const who: Who | null = user === 'admin' && password === s.password ? 'admin' : user === s.guestEmail && s.guestPassword !== null && password === s.guestPassword ? 'guest' : null;
    if (!who) return { status: 401 as const };
    write({ ...s, logged: true, who });
    return { status: 200 as const, account: account(read()) };
  },
  /** o convite simulado vale uma vez; registrar abre a sessão da conta convidada */
  inviteEmail: (token: string) => (token === MOCK_TOKENS.invite ? (read().usedTokens.includes(token) ? null : GUEST_EMAIL) : (mockLinks.usableInvite(token)?.email ?? null)),
  register(token: string, password: string) {
    const email = mockAuth.inviteEmail(token);
    if (!email) return null;
    const s = read();
    if (token !== MOCK_TOKENS.invite) mockLinks.use(token);
    write({ ...s, logged: true, who: 'guest', guestEmail: email, guestPassword: password, usedTokens: [...s.usedTokens, token] });
    return account(read());
  },
  resetLabel: (token: string) => (token === MOCK_TOKENS.reset ? (read().usedTokens.includes(token) ? null : MOCK_TOKENS.resetLabel) : mockLinks.resetLabelOf(token)),
  useResetLink(token: string) {
    if (!mockAuth.resetLabel(token)) return false;
    if (token !== MOCK_TOKENS.reset) mockLinks.use(token);
    write({ ...read(), usedTokens: [...read().usedTokens, token] });
    return true;
  },
  setDisplayName(displayName: string) {
    const s = read();
    write({ ...s, names: { ...s.names, [s.who]: displayName } });
    return account(read());
  },
  mySessions(): MySession[] {
    const s = read();
    return sessionsOf(s.who)
      .filter((x) => !s.endedSessions.includes(x.id))
      .map((x) => ({ id: x.id, createdAt: AGO(x.ago), lastSeenAt: AGO(x.seen), expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), ip: x.ip, userAgent: x.userAgent, current: x.seen === 0 }));
  },
  /** `current` não se encerra por aqui (409); desconhecida ou já encerrada, 404 */
  endMySession(id: number): 'ended' | 'current' | 'missing' {
    const s = read();
    const x = sessionsOf(s.who).find((i) => i.id === id && !s.endedSessions.includes(id));
    if (!x) return 'missing';
    if (x.seen === 0) return 'current';
    write({ ...s, endedSessions: [...s.endedSessions, id] });
    return 'ended';
  },
  logout: () => write({ ...read(), logged: false }),
  /** `null` se a senha atual não confere */
  changePassword(current: string, next: string) {
    const s = read();
    if (current !== s.password) return null;
    write({ ...s, password: next });
    return account(read());
  },
};
