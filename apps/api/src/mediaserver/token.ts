// Assinador e conferidor do link do servidor de mídia (apps/media), contrato v1: apps/media/contrato/token.md.
// A referência é o Go (internal/assinatura); os testes conferem este arquivo contra os mesmos vetores.
import { createHmac, timingSafeEqual } from 'node:crypto';

/** segredo em texto: o HMAC usa os bytes UTF-8, como o Go faz com o valor do .env */
export interface SigningKey {
  id: string;
  secret: string;
}

export type RejectReason = 'formato' | 'versao' | 'chave' | 'assinatura' | 'vencido' | 'prefixo' | 'modo' | 'revogado';
export type VerifyResult = { reason: 'ok'; session: string; keyId: string } | { reason: RejectReason };

const MAX_TOKEN = 1024;
const MIN_SECRET = 32;
/** unidade de arredondamento da validade do link (`linkExpiry`) */
export const HOUR = 3600;

const nowS = () => Math.floor(Date.now() / 1000);
const hmac = (secret: string, data: Buffer) => createHmac('sha256', secret).update(data).digest();

/** compara em tempo constante; tamanhos diferentes dão false antes do timingSafeEqual (que lançaria) */
export function constantTimeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** validade do link: agora + duração mínima, arredondada para cima até a hora cheia (o mesmo link vale a hora inteira) */
export function linkExpiry(now: number, minTtlS: number): number {
  return Math.ceil((now + minTtlS) / HOUR) * HOUR;
}

/** token = base64url(carga) "." base64url(HMAC-SHA256); carga com os campos na ordem v,k,e,p,s,m, modo leitura */
export function signToken(key: SigningKey, claims: { expiresAt: number; prefix: string; session?: string }): string {
  const { expiresAt: e, prefix: p, session: s } = claims;
  const carga = Buffer.from(JSON.stringify(s ? { v: 1, k: key.id, e, p, s, m: 'r' } : { v: 1, k: key.id, e, p, m: 'r' }), 'utf8');
  return `${carga.toString('base64url')}.${hmac(key.secret, carga).toString('base64url')}`;
}

/** base64url canônico, sem "=": recodificar tem de devolver o mesmo texto (recusa bits de sobra, como o Strict do Go) */
function decodeCanonical(part: string): Buffer | null {
  const b = Buffer.from(part, 'base64url');
  return b.toString('base64url') === part ? b : null;
}

type Claims = { v: number; k: string; e: number; p: string; s?: string; m: string };

// só delimita o texto; caractere de controle cru e escape inválido quem recusa é o JSON.parse (lança: formato)
const STRING = /"(?:[^"\\]|\\.)*"/y;
const INTEGER = /-?(?:0|[1-9][0-9]*)(?![0-9.eE])/y;
const WS = /[ \t\n\r]*/y;
const INT_FIELDS = new Set(['v', 'e']);
const STR_FIELDS = new Set(['k', 'p', 's', 'm']);

/**
 * Leitura estrita da carga, a mesma do lerCarga do Go: só os nomes exatos, cada um uma vez, sem null,
 * inteiros sem fração nem expoente, nada depois do objeto. O JSON.parse sozinho ficaria com a última chave
 * repetida. Diferença conhecida: inteiro fora do seguro do JavaScript (2^53) recusa aqui e o Go aceitaria;
 * nenhuma validade real chega perto.
 */
function readClaims(json: string): Claims | null {
  let i = 0;
  const match = (re: RegExp): string | null => {
    re.lastIndex = i;
    const m = re.exec(json);
    if (!m) return null;
    i = re.lastIndex;
    return m[0];
  };
  const ws = () => void match(WS);
  const fields = new Map<string, number | string>();
  ws();
  if (json[i++] !== '{') return null;
  ws();
  if (json[i] === '}') i++;
  else {
    for (;;) {
      const rawName = match(STRING);
      if (rawName === null) return null;
      const name = JSON.parse(rawName) as string;
      if (fields.has(name) || (!INT_FIELDS.has(name) && !STR_FIELDS.has(name))) return null;
      ws();
      if (json[i++] !== ':') return null;
      ws();
      if (INT_FIELDS.has(name)) {
        const raw = match(INTEGER);
        const n = raw === null ? NaN : Number(raw);
        if (!Number.isSafeInteger(n)) return null;
        fields.set(name, n);
      } else {
        const raw = match(STRING);
        if (raw === null) return null;
        fields.set(name, JSON.parse(raw) as string);
      }
      ws();
      const sep = json[i++];
      if (sep === '}') break;
      if (sep !== ',') return null;
      ws();
    }
  }
  ws();
  if (i !== json.length) return null;
  const c = Object.fromEntries(fields) as Partial<Claims>;
  if (c.v === undefined || c.k === undefined || c.e === undefined || c.p === undefined || c.m === undefined || c.p === '') return null;
  return c as Claims;
}

/** o prefixo cobre o caminho igual a ele ou, se termina em "/", tudo que começa com ele */
const covers = (p: string, path: string) => path === p || (p.endsWith('/') && path.startsWith(p));

/**
 * Confere o token para ler `path` (relativo à pasta de mídia, já validado por quem chama: o Go valida o caminho
 * antes do prefixo). `keys[0]` é a atual e `keys[1]` a anterior; segredo com menos de 32 bytes nunca autentica.
 * `revoked`: id da sessão para o instante (segundos Unix) até o qual ela fica recusada. Ordem e motivos do Go.
 */
export function verifyToken(
  token: string,
  path: string,
  keys: readonly SigningKey[],
  opts: { now?: number; revoked?: ReadonlyMap<string, number> } = {},
): VerifyResult {
  const now = opts.now ?? nowS();
  if (token.length === 0 || token.length > MAX_TOKEN || !/^[A-Za-z0-9_.-]+$/.test(token)) return { reason: 'formato' };
  const dot = token.indexOf('.');
  if (dot <= 0) return { reason: 'formato' };
  const carga = decodeCanonical(token.slice(0, dot));
  const sig = decodeCanonical(token.slice(dot + 1));
  if (!carga || !sig || sig.length !== 32) return { reason: 'formato' };

  // o "k" só é lido depois de autenticado; por isso a carga é testada contra as duas chaves
  const valid = keys.slice(0, 2).map((k) => (Buffer.byteLength(k.secret, 'utf8') >= MIN_SECRET ? k : null));
  const [current, previous] = valid;
  const matches = (k: SigningKey | null | undefined): k is SigningKey => !!k && constantTimeEqual(hmac(k.secret, carga), sig);
  let used: SigningKey;
  let other: SigningKey | null | undefined;
  if (matches(current)) [used, other] = [current, previous];
  else if (matches(previous)) [used, other] = [previous, current];
  else return { reason: 'assinatura' };

  let c: Claims | null;
  try {
    c = readClaims(carga.toString('utf8'));
  } catch {
    c = null;
  }
  if (!c) return { reason: 'formato' };
  if (c.v !== 1) return { reason: 'versao' };
  if (c.k !== used.id) {
    // atual e anterior com o mesmo segredo e ids diferentes: o HMAC bate com as duas e o "k" escolhe
    if (!other || c.k !== other.id || !matches(other)) return { reason: 'chave' };
    used = other;
  }
  if (c.m !== 'r') return { reason: 'modo' };
  if (now >= c.e) return { reason: 'vencido' };
  if (!covers(c.p, path)) return { reason: 'prefixo' };
  const s = c.s ?? '';
  const until = s ? opts.revoked?.get(s) : undefined;
  if (until !== undefined && now < until) return { reason: 'revogado' };
  return { reason: 'ok', session: s, keyId: used.id };
}
