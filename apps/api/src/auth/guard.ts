import type { Permission } from '@friend-cine/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { IncomingHttpHeaders } from 'node:http';
import { requireActor, type Actor } from '../actor.js';
import { AppError } from '../errors.js';
import { clientAddress } from '../rooms/address.js';
import { readSession, type ReadSession } from './sessions.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** permissão que a rota exige (sessão válida, sem troca de senha pendente) */
    permission?: Permission;
    /** rota aberta que não é GET: sem sessão, mas com a conferência do Origin */
    open?: true;
  }
  interface FastifyRequest {
    /** conta da sessão do cookie, ou nula (posta pela guarda global no onRequest) */
    account: ReadSession | null;
  }
}

export const SESSION_COOKIE = 'fc_session';

/** Valor do cookie `fc_session` do cabeçalho Cookie (lido à mão, sem dependência). */
export function readSessionCookie(header: string | undefined): string | null {
  for (const part of header?.split(';') ?? []) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) return part.slice(i + 1).trim() || null;
  }
  return null;
}

// par em que se confia: a mesma regra (e o mesmo TRUST_CF_CONNECTING_IP) do endereço do visitante em rooms/address.ts
const PROBE = '192.0.2.1';
const trustedPeer = (req: FastifyRequest) => clientAddress(req.ip, { 'cf-connecting-ip': PROBE }, req.server.config.TRUST_CF_CONNECTING_IP) === PROBE;

/** O pedido chegou por HTTPS: atrás do túnel o servidor só vê HTTP, então vale o X-Forwarded-Proto de um par de confiança. */
function cameByHttps(req: FastifyRequest): boolean {
  const proto = req.headers['x-forwarded-proto'];
  const first = (Array.isArray(proto) ? proto[0] : proto)?.split(',')[0]?.trim().toLowerCase();
  return first === 'https' && trustedPeer(req);
}

/** Endereço de quem pediu, com a regra das salas (conta de tentativas, sessão). */
export const requestAddress = (req: FastifyRequest): string => clientAddress(req.ip, req.headers, req.server.config.TRUST_CF_CONNECTING_IP);

const cookieAttrs = (req: FastifyRequest) => `Path=/; HttpOnly; SameSite=Lax${cameByHttps(req) ? '; Secure' : ''}`;

export function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string, expiresAt: Date): void {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  reply.header('set-cookie', `${SESSION_COOKIE}=${token}; Max-Age=${maxAge}; ${cookieAttrs(req)}`);
}

export function clearSessionCookie(req: FastifyRequest, reply: FastifyReply): void {
  reply.header('set-cookie', `${SESSION_COOKIE}=; Max-Age=0; ${cookieAttrs(req)}`);
}

/** Sem sessão → 401; troca de senha pendente ou sem a permissão → 403. Para o que não é rota do Fastify (tus, socket) também. */
export function requirePermission(req: { account: ReadSession | null }, permission: Permission): ReadSession {
  const a = req.account;
  if (!a) throw new AppError('UNAUTHORIZED', 'Entre com a sua conta', 401);
  if (a.mustChangePassword) throw new AppError('FORBIDDEN', 'Troque a senha antes de continuar', 403);
  if (!a.permissions.includes(permission)) throw new AppError('FORBIDDEN', 'Sua conta não tem permissão para isso', 403);
  return a;
}

/** Quem fez: a conta da sessão, se houver; senão o apelido do cabeçalho, como hoje (ausente → 400). */
export function actorOf(req: FastifyRequest): Actor {
  if (req.account) return { name: req.account.displayName, accountId: req.account.id };
  return { name: requireActor(req), accountId: null };
}

/** Origin presente e de outro host: pedido vindo de outro site (o cookie é Lax, mas a conferência fica explícita). */
export function crossOrigin(headers: IncomingHttpHeaders): boolean {
  const origin = headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host !== headers.host;
  } catch {
    return true; // "null" e lixo: não é o próprio site
  }
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Guarda global no onRequest (antes de ler e validar o corpo): lê o cookie, põe `req.account` (renovando o cookie quando a
 * sessão renova) e aplica a permissão de `config.permission`; `config.open` só confere o Origin. Rota que não é de leitura
 * sem nenhum dos dois nem chega a ser registrada.
 */
export function installGuard(app: FastifyInstance): void {
  app.decorateRequest('account', null);
  app.addHook('onRoute', (route) => {
    const { permission, open } = route.config ?? {};
    const methods = [route.method].flat();
    if (!permission && !open && methods.some((m) => !READ_METHODS.has(m)))
      throw new Error(`Rota ${methods.join(',')} ${route.url} sem config.permission nem config.open`);
  });
  app.addHook('onRequest', async (req, reply) => {
    // arquivos de vídeo e imagem são abertos e pedidos aos montes (segmentos HLS): não pagam uma leitura de sessão cada
    const token = /^\/(media|images)\//.test(req.url) ? null : readSessionCookie(req.headers.cookie);
    req.account = token ? await readSession(app.db, token) : null;
    if (token && req.account?.renewedUntil) setSessionCookie(req, reply, token, req.account.renewedUntil);
    if (req.is404) return;
    const { permission } = req.routeOptions.config;
    if (!READ_METHODS.has(req.method) && crossOrigin(req.headers)) throw new AppError('FORBIDDEN', 'Pedido de outra origem recusado', 403);
    if (permission) requirePermission(req, permission);
  });
}
