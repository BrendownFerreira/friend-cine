// Cliente do canal de controle do servidor de mídia (apps/media/internal/controle): saúde, chaves e revogação,
// com Bearer fixo. Nenhuma mensagem de erro traz o token nem o corpo da resposta.
import type { MediaConfig } from './config.js';
import type { SigningKey } from './token.js';

export interface MediaHealth {
  version: string;
  uptimeS: number;
  /** início estimado do processo (segundos Unix) = agora - tempo no ar; reserva para um Go sem o campo arranque */
  startedAtS: number;
  /** id aleatório do processo do Go (campo arranque), novo a cada reinício; null num Go que não o manda */
  bootId: string | null;
  diskFreeBytes: number | null;
  mediaAccessible: boolean;
  keyIds: string[];
}

export type MediaControlErrorKind = 'fora_do_ar' | 'nao_autorizado' | 'recusado' | 'resposta_invalida';

export class MediaControlError extends Error {
  constructor(
    readonly kind: MediaControlErrorKind,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    const texto = {
      fora_do_ar: 'o servidor de mídia não respondeu',
      nao_autorizado: 'o servidor de mídia recusou o token de controle',
      recusado: 'o servidor de mídia recusou o pedido',
      resposta_invalida: 'o servidor de mídia respondeu fora do formato esperado',
    }[kind];
    super(status ? `${texto} (HTTP ${status})` : texto, options);
    this.name = 'MediaControlError';
  }
}

export interface MediaControl {
  health(): Promise<MediaHealth>;
  /** troca as chaves do Go (vivem só na memória dele: num reinício volta a do .env da peça) */
  installKeys(current: SigningKey, previous?: SigningKey): Promise<void>;
  /** recusa os tokens da sessão até `until` (segundos Unix); o Go exige entre agora e 30 dias */
  revoke(session: string, until: number): Promise<void>;
}

/** o tempo no ar vem em segundos inteiros: o início estimado oscila ~1 s entre leituras do mesmo processo */
const RESTART_SLACK_S = 2;

/** o Go reiniciou entre as duas leituras (e esqueceu as revogações): o arranque mudou, ou, sem ele, o início estimado andou além da folga */
export function mediaRestarted(before: MediaHealth, after: MediaHealth): boolean {
  if (before.bootId !== null && after.bootId !== null) return before.bootId !== after.bootId;
  return after.startedAtS - before.startedAtS > RESTART_SLACK_S;
}

export function createMediaControl(
  config: Pick<MediaConfig, 'controlUrl' | 'controlToken'>,
  opts: { timeoutMs?: number; now?: () => number } = {},
): MediaControl {
  const base = config.controlUrl.replace(/\/+$/, '');
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));

  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: { authorization: `Bearer ${config.controlToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
      });
    } catch (cause) {
      throw new MediaControlError('fora_do_ar', undefined, { cause });
    }
    if (res.ok) return res;
    await res.body?.cancel();
    if (res.status === 401) throw new MediaControlError('nao_autorizado', 401);
    throw new MediaControlError(res.status >= 500 ? 'fora_do_ar' : 'recusado', res.status);
  }

  return {
    async health() {
      const res = await call('GET', '/controle/saude');
      let b: Record<string, unknown>;
      try {
        b = (await res.json()) as Record<string, unknown>;
      } catch (cause) {
        throw new MediaControlError('resposta_invalida', undefined, { cause });
      }
      const ok =
        b !== null &&
        typeof b === 'object' &&
        typeof b.versao === 'string' &&
        Number.isSafeInteger(b.no_ar_segundos) &&
        (b.arranque === undefined || typeof b.arranque === 'string') &&
        (b.disco_livre_bytes === null || typeof b.disco_livre_bytes === 'number') &&
        typeof b.midia_acessivel === 'boolean' &&
        Array.isArray(b.chaves) &&
        b.chaves.every((k) => typeof k === 'string');
      if (!ok) throw new MediaControlError('resposta_invalida');
      const uptimeS = b.no_ar_segundos as number;
      return {
        version: b.versao as string,
        uptimeS,
        startedAtS: now() - uptimeS,
        bootId: (b.arranque as string | undefined) ?? null,
        diskFreeBytes: b.disco_livre_bytes as number | null,
        mediaAccessible: b.midia_acessivel as boolean,
        keyIds: b.chaves as string[],
      };
    },
    async installKeys(current, previous) {
      const k = (c: SigningKey) => ({ id: c.id, segredo: c.secret });
      await call('PUT', '/controle/chaves', { atual: k(current), anterior: previous ? k(previous) : null });
    },
    async revoke(session, until) {
      await call('POST', '/controle/revogar', { sessao: session, ate: until });
    },
  };
}
