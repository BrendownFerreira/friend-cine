// Portão do servidor de mídia: acompanha a saúde do Go pelo canal de controle e diz se o vídeo pode ser repassado.
// Estados e regras: decisões 5, 8 e 9 do plano docs/planos/2026-12-09-midia-pelo-servidor-go.md.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { requireSession } from '../auth/guard.js';
import type { SessionRevoker } from '../auth/sessions.js';
import type { Db } from '../db/index.js';
import type { MediaConfig } from './config.js';
import { createMediaControl, MediaControlError, mediaRestarted, type MediaHealth } from './control.js';
import { createMediaLinks, type MediaLink, type MediaLinks } from './links.js';
import { HOUR, linkExpiry, signToken, type SigningKey } from './token.js';

export type MediaState = 'unconfigured' | 'unknown' | 'up' | 'down' | 'key_mismatch' | 'dir_mismatch';
export const MEDIA_HEALTH_INTERVAL_MS = 10_000;
export const MEDIA_CONTROL_TIMEOUT_MS = 2_000;
/** sem configuração os links ainda saem (masterUrl nulo continua querendo dizer "sem versão pronta"), com esta chave só na memória */
const EPHEMERAL_KEY_ID = 'efemera';
const DEFAULT_TTL_S = 21600;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const SESSION_ID = /^[1-9][0-9]*$/;
/** sessões guardadas no mapa sessão → conta: muito acima das sessões vivas de um servidor de amigos, e uns poucos MB no pior caso */
const ACCOUNTS_MAX = 10_000;

export interface MediaGate extends SessionRevoker {
  readonly state: MediaState;
  readonly config: MediaConfig | null;
  readonly links: MediaLinks;
  readonly keyId: string;
  /** confere a saúde agora (uma conferência por vez: quem chega durante uma espera a mesma) */
  check(): Promise<MediaState>;
  /** true se up; senão roda (ou espera) a conferência */
  ensureUp(): Promise<boolean>;
  /** o repasse não conectou: a próxima leitura confere antes */
  markDown(): void;
  /** chamada a cada passagem para up (e quando o Go reiniciou), antes de o estado virar up, depois do reenvio das revogações */
  onReconnect(fn: () => Promise<void>): void;
  /** a conta da sessão (teto por conta do repasse): uma consulta na primeira vez, depois da memória; null se o banco não a conhece */
  accountOf(sessionId: string): Promise<number | null>;
  start(): void;
  stop(): void;
}

/** Os links de mídia do pedido: só quem tem sessão recebe, e o token leva a sessão (401/403 como `requireSession`). */
export const sessionLink = (req: FastifyRequest): MediaLink => req.server.mediaGate.links.forSession(requireSession(req).sessionId);

export function createMediaGate(o: { config: MediaConfig | null; db: Db; mediaDir: string; log: FastifyBaseLogger; now?: () => number }): MediaGate {
  const { config, log } = o;
  const key: SigningKey = config?.signingKey ?? { id: EPHEMERAL_KEY_ID, secret: randomBytes(32).toString('hex') };
  const ttlS = config?.linkTtlS ?? DEFAULT_TTL_S;
  /** sessões encerradas → até quando um link delas pode valer; o master e o repasse da API recusam por ela, sem consulta por pedaço */
  const revoked = new Map<string, number>();
  /** revogações devidas ao Go (sessão → prazo): entram antes da ida e só saem com a confirmação dele */
  const pending = new Map<string, number>();
  /** sessão → conta, para o teto por conta do repasse; a que o banco não conhece não fica, a encerrada sai */
  const accounts = new Map<string, Promise<number | null>>();
  /**
   * Prazo da revogação de uma sessão encerrada em `at`: a maior validade de link emitida até ali mais uma unidade de
   * arredondamento, porque o pedido que já passou pela conferência da sessão e assina um instante depois cai na unidade seguinte.
   */
  const revokeUntil = (at: number) => linkExpiry(at, ttlS) + HOUR;
  const links =createMediaLinks({ key, ttlS, publicUrl: config?.publicUrl ?? null, now: o.now, revoked });
  const control = config ? createMediaControl(config, { timeoutMs: MEDIA_CONTROL_TIMEOUT_MS }) : null;
  const local = config ? LOCAL_HOSTS.has(new URL(config.url).hostname) : false;
  const nowS = () => Math.floor(Date.now() / 1000);

  /**
   * O banco é a fila (decisão 13): lê as sessões encerradas cujo link ainda pode valer (o prazo de `revokeUntil`), guarda na lista da API e manda ao Go: todas quando ele acabou de voltar ou reiniciou, só as
   * que a lista não tinha (encerradas por outro processo, como o admin:repor) nas outras conferências. Quem falha aqui lança,
   * e o estado não vira up: nada se repassa antes de o Go saber de todas.
   */
  async function syncRevoked(all: boolean): Promise<void> {
    const now = nowS();
    // as devidas vão sempre, qualquer que seja `all`: a lista `revoked` diz o que a API recusa, não o que o Go já sabe
    for (const [id, until] of pending) {
      if (until > now + 2) await control!.revoke(id, until);
      if (pending.get(id) === until) pending.delete(id);
    }
    const rows = await o.db.session.findMany({ where: { revokedAt: { gt: new Date((now - ttlS - 2 * HOUR) * 1000) } }, select: { id: true, revokedAt: true } });
    for (const [id, until] of revoked) if (until <= now) revoked.delete(id);
    for (const r of rows) {
      const id = String(r.id);
      const until = revokeUntil(Math.floor(r.revokedAt!.getTime() / 1000));
      // o Go recusa `ate` que já passou (2 s de folga para o relógio dele): um link que vence até lá já não abre
      if (until <= now + 2) continue;
      const known = revoked.has(id);
      revoked.set(id, until);
      if (all || !known) await control!.revoke(id, until);
    }
  }

  const reconnects: (() => Promise<void>)[] = [];
  let state: MediaState = config ? 'unknown' : 'unconfigured';
  let lastHealth: MediaHealth | null = null;
  let running: Promise<MediaState> | null = null;
  let timer: NodeJS.Timeout | null = null;
  /** muda a cada markDown: a conferência que começou antes não vale como passagem para up */
  let generation = 0;

  /** grava um arquivo na pasta da API e pede pelo Go: o mesmo corpo prova que os dois leem a mesma pasta */
  async function sameDir(cfg: MediaConfig): Promise<boolean> {
    const id = randomUUID();
    const rel = `sonda/${id}.vtt`;
    const file = path.join(o.mediaDir, 'sonda', `${id}.vtt`);
    const body = `WEBVTT\n\nsonda ${id}\n`;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
    try {
      const token = signToken(key, { expiresAt: Math.floor(Date.now() / 1000) + 60, prefix: rel });
      const res = await fetch(`${cfg.url}/s/${token}/${rel}`, { signal: AbortSignal.timeout(MEDIA_CONTROL_TIMEOUT_MS) });
      return res.status === 200 && (await res.text()) === body;
    } finally {
      rmSync(file, { force: true });
    }
  }

  async function run(cfg: MediaConfig): Promise<MediaState> {
    const gen = generation;
    let next: MediaState;
    try {
      const health = await control!.health();
      // o Go reiniciou desde a última conferência e esqueceu as revogações: vale como passagem para up (reenvio antes de
      // repassar; quem pede vídeo enquanto isso espera esta conferência)
      if (state === 'up' && lastHealth && mediaRestarted(lastHealth, health)) {
        state = 'down';
        log.info('servidor de mídia reiniciou: reenviando as revogações');
      }
      lastHealth = health;
      if (!health.keyIds.includes(cfg.signingKey.id)) next = 'key_mismatch';
      else if (state !== 'up' && local && !(await sameDir(cfg))) next = 'dir_mismatch';
      else next = 'up';
      if (next === 'up') {
        await syncRevoked(state !== 'up');
        if (state !== 'up') for (const fn of reconnects) await fn();
      }
    } catch (err) {
      next = 'down';
      log.warn({ kind: err instanceof MediaControlError ? err.kind : (err as { name?: string }).name }, 'servidor de mídia fora do ar');
    }
    // uma revogação falhou durante esta conferência (markDown): ela fica devida e vai na próxima, antes de qualquer repasse
    if (gen !== generation) next = 'down';
    if (next !== state) log.info({ mediaServer: next }, 'servidor de mídia mudou de estado');
    state = next;
    return state;
  }

  const gate: MediaGate = {
    get state() {
      return state;
    },
    config,
    links,
    keyId: key.id,
    check() {
      if (!config) return Promise.resolve(state);
      running ??= run(config).finally(() => (running = null));
      return running;
    },
    async ensureUp() {
      if (state === 'up') return true;
      if (!config) return false;
      return (await gate.check()) === 'up';
    },
    markDown() {
      if (!config) return;
      state = 'down';
      generation++;
    },
    onReconnect(fn) {
      reconnects.push(fn);
    },
    accountOf(sessionId) {
      const known = accounts.get(sessionId);
      if (known) return known;
      if (!SESSION_ID.test(sessionId)) return Promise.resolve(null);
      // shortcut: cheio, sai a mais antiga por ordem de entrada (não a menos usada); a que sai só volta a custar uma consulta
      if (accounts.size >= ACCOUNTS_MAX) accounts.delete(accounts.keys().next().value!);
      const found = o.db.session.findUnique({ where: { id: Number(sessionId) }, select: { accountId: true } }).then((s) => s?.accountId ?? null);
      accounts.set(sessionId, found);
      // os pedidos que chegam durante a consulta esperam a mesma; desconhecida ou falha do banco não fica guardada
      const drop = () => void (accounts.get(sessionId) === found && accounts.delete(sessionId));
      found.then((a) => a === null && drop(), drop);
      return found;
    },
    async revoke(sessionIds) {
      const until = revokeUntil(nowS());
      const ids = sessionIds.map(String);
      // a API recusa já, mesmo que o Go não receba
      for (const id of ids) {
        revoked.set(id, until);
        accounts.delete(id);
      }
      if (!control) return;
      for (const id of ids) pending.set(id, until);
      try {
        for (const id of ids) {
          await control.revoke(id, until);
          if (pending.get(id) === until) pending.delete(id);
        }
      } catch (err) {
        // fica devida: a próxima conferência a manda, e o portão não volta a up antes de o Go confirmar
        gate.markDown();
        log.warn({ kind: err instanceof MediaControlError ? err.kind : (err as { name?: string }).name }, 'revogação não chegou ao servidor de mídia; vai no reenvio');
      }
    },
    start() {
      if (!config || timer) return;
      void gate.check();
      timer = setInterval(() => void gate.check(), MEDIA_HEALTH_INTERVAL_MS);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
  return gate;
}
