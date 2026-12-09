// Sessão simulada. Por padrão há um admin logado; `?sem-sessao` na URL de carga simula o visitante, `?com-sessao` volta ao padrão.
// O estado fica no sessionStorage: navegar dentro do app (o parâmetro some da URL) ou recarregar não muda a escolha.
import { PERMISSIONS, type SessionAccount } from '@friend-cine/shared';

type State = { logged: boolean; password: string };
const KEY = 'friend-cine:mock-sessao';
const FIRST_PASSWORD = 'admin'; // a conta padrão da API real: o primeiro login obriga a trocar
const DEFAULT: State = { logged: true, password: 'senha-simulada-1' };
const VISITOR: State = { logged: false, password: FIRST_PASSWORD };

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

const account = (s: State): SessionAccount => ({
  id: 1, username: 'admin', email: null, displayName: 'Administrador', role: { id: 1, slug: 'admin', name: 'Administrador' },
  permissions: [...PERMISSIONS], mustChangePassword: s.password === FIRST_PASSWORD,
});

export const mockAuth = {
  me: () => ({ account: read().logged ? account(read()) : null, mail: false }),
  /** volta ao visitante com a senha padrão (os testes partem daqui) */
  reset: () => write({ ...VISITOR }),
  logged: () => read().logged,
  mustChange: () => read().logged && read().password === FIRST_PASSWORD,
  login(username: string, password: string) {
    const s = read();
    // usuário "limite" simula o bloqueio por tentativas
    if (username.toLowerCase() === 'limite') return { status: 429 as const };
    if (username.toLowerCase() !== 'admin' || password !== s.password) return { status: 401 as const };
    write({ ...s, logged: true });
    return { status: 200 as const, account: account(read()) };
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
