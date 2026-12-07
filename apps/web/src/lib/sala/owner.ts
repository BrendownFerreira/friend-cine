// Chave de dono das salas criadas neste navegador. Sem armazenamento (modo privado restrito), vale só nesta aba.
const PREFIX = 'friend-cine:dono:';
const memory = new Map<string, string>();

export function saveOwnerKey(roomId: string, key: string): void {
  memory.set(roomId, key);
  try {
    localStorage.setItem(PREFIX + roomId, key);
  } catch {
    // sem localStorage: fica só na memória
  }
}

export function ownerKeyOf(roomId: string): string | undefined {
  try {
    return localStorage.getItem(PREFIX + roomId) ?? memory.get(roomId);
  } catch {
    return memory.get(roomId);
  }
}

// Senha da sala: o dono guarda no navegador (localStorage), quem entrou com ela só na aba (sessionStorage).
const PASSWORD_PREFIX = 'friend-cine:senha:';
const passwords = new Map<string, string>();
const stores = (): Storage[] => {
  const out: Storage[] = [];
  try {
    out.push(localStorage);
  } catch {
    // sem localStorage
  }
  try {
    out.push(sessionStorage);
  } catch {
    // sem sessionStorage
  }
  return out;
};

export function savePassword(roomId: string, password: string, keep: 'browser' | 'tab'): void {
  passwords.set(roomId, password);
  try {
    (keep === 'browser' ? localStorage : sessionStorage).setItem(PASSWORD_PREFIX + roomId, password);
  } catch {
    // sem armazenamento: fica só na memória
  }
}

export function passwordOf(roomId: string): string | undefined {
  for (const s of stores()) {
    try {
      const v = s.getItem(PASSWORD_PREFIX + roomId);
      if (v !== null) return v;
    } catch {
      // armazenamento recusou a leitura: tenta o próximo
    }
  }
  return passwords.get(roomId);
}

export function forgetPassword(roomId: string): void {
  passwords.delete(roomId);
  for (const s of stores()) {
    try {
      s.removeItem(PASSWORD_PREFIX + roomId);
    } catch {
      // nada a apagar
    }
  }
}
