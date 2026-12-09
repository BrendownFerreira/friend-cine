// Portão do servidor de mídia: acompanha a saúde do Go pelo canal de controle e diz se o vídeo pode ser repassado.
// Estados e regras: decisões 5, 8 e 9 do plano docs/planos/2026-12-09-midia-pelo-servidor-go.md.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { requireSession } from '../auth/guard.js';
import type { Db } from '../db/index.js';
import type { MediaConfig } from './config.js';
import { createMediaControl, MediaControlError } from './control.js';
import { createMediaLinks, type MediaLink, type MediaLinks } from './links.js';
import { signToken, type SigningKey } from './token.js';

export type MediaState = 'unconfigured' | 'unknown' | 'up' | 'down' | 'key_mismatch' | 'dir_mismatch';
export const MEDIA_HEALTH_INTERVAL_MS = 10_000;
export const MEDIA_CONTROL_TIMEOUT_MS = 2_000;
/** sem configuração os links ainda saem (masterUrl nulo continua querendo dizer "sem versão pronta"), com esta chave só na memória */
const EPHEMERAL_KEY_ID = 'efemera';
const DEFAULT_TTL_S = 21600;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface MediaGate {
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
  /** chamada a cada passagem para up, antes de o estado virar up (o reenvio das revogações) */
  onReconnect(fn: () => Promise<void>): void;
  start(): void;
  stop(): void;
}

/** Os links de mídia do pedido: só quem tem sessão recebe, e o token leva a sessão (401/403 como `requireSession`). */
export const sessionLink = (req: FastifyRequest): MediaLink => req.server.mediaGate.links.forSession(requireSession(req).sessionId);

export function createMediaGate(o: { config: MediaConfig | null; db: Db; mediaDir: string; log: FastifyBaseLogger; now?: () => number }): MediaGate {
  const { config, log } = o;
  const key: SigningKey = config?.signingKey ?? { id: EPHEMERAL_KEY_ID, secret: randomBytes(32).toString('hex') };
  const links = createMediaLinks({ key, ttlS: config?.linkTtlS ?? DEFAULT_TTL_S, publicUrl: config?.publicUrl ?? null, now: o.now });
  const control = config ? createMediaControl(config, { timeoutMs: MEDIA_CONTROL_TIMEOUT_MS }) : null;
  const local = config ? LOCAL_HOSTS.has(new URL(config.url).hostname) : false;
  const reconnects: (() => Promise<void>)[] = [];
  let state: MediaState = config ? 'unknown' : 'unconfigured';
  let running: Promise<MediaState> | null = null;
  let timer: NodeJS.Timeout | null = null;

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
    let next: MediaState;
    try {
      const health = await control!.health();
      if (!health.keyIds.includes(cfg.signingKey.id)) next = 'key_mismatch';
      else if (state !== 'up' && local && !(await sameDir(cfg))) next = 'dir_mismatch';
      else next = 'up';
      // ponto de encaixe da Task 3d: o reenvio das revogações entra por onReconnect
      if (next === 'up' && state !== 'up') for (const fn of reconnects) await fn();
    } catch (err) {
      next = 'down';
      log.warn({ kind: err instanceof MediaControlError ? err.kind : (err as { name?: string }).name }, 'servidor de mídia fora do ar');
    }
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
      if (config) state = 'down';
    },
    onReconnect(fn) {
      reconnects.push(fn);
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
