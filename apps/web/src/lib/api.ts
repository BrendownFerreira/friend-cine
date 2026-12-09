import { ApiErrorSchema, PUBLIC_ROUTES, routes, type ErrorCode } from '@friend-cine/shared';
import type { z } from 'zod';

export class ApiClientError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

type Routes = typeof routes;

// 401/403 numa rota que pede sessão (fora de PUBLIC_ROUTES, onde o 401 é só "senha errada" ou "link inválido"): quem cuida da sessão decide o que fazer (ver lib/auth/session.ts)
let authFailure: ((status: 401 | 403) => void) | null = null;
export const onAuthFailure = (fn: (status: 401 | 403) => void) => void (authFailure = fn);
/** Para quem fala sem passar por `apiCall` (o aperto de mão do socket) avisar a mesma coisa. */
export const reportAuthFailure = (status: 401 | 403) => authFailure?.(status);
const isPublic = (name: string) => (PUBLIC_ROUTES as readonly string[]).includes(name);
// o campo vira opcional quando a rota não o declara ou quando todos os seus campos têm padrão (ex.: paginação)
type InputOf<K extends keyof Routes, F extends 'params' | 'query' | 'body'> = Routes[K] extends Record<F, infer S extends z.ZodType>
  ? Partial<z.input<S>> extends z.input<S>
    ? { [P in F]?: z.input<S> }
    : { [P in F]: z.input<S> }
  : { [P in F]?: never };
type CallInput<K extends keyof Routes> = InputOf<K, 'params'> & InputOf<K, 'query'> & InputOf<K, 'body'>;

/** Chama uma rota do contrato: monta o caminho e valida a resposta com o schema. A conta vai no cookie da sessão. `keepalive`: o pedido sobrevive ao fechar da página. */
export async function apiCall<K extends keyof Routes>(name: K, input: CallInput<K>, init?: { keepalive?: boolean }): Promise<z.infer<Routes[K]['response']>> {
  const route: { method: string; path: string; params?: z.ZodType; query?: z.ZodType; response: z.ZodType } = routes[name];
  const { params, query, body } = input as { params?: unknown; query?: unknown; body?: unknown };

  // valida antes de montar a URL: params ausentes ou com "..", "/" etc. nunca chegam ao fetch
  const parsed = (schema: z.ZodType | undefined, value: unknown): Record<string, unknown> => {
    if (!schema) return {};
    const r = schema.safeParse(value ?? {});
    if (!r.success) throw new ApiClientError('VALIDATION', `Entrada inválida para ${String(name)}: ${r.error.message}`, 0);
    return r.data as Record<string, unknown>;
  };
  const p = parsed(route.params, params);
  const q = parsed(route.query, query);

  let url = route.path.replace(/:(\w+)/g, (_, key: string) => {
    const segment = String(p[key]);
    if (segment === '' || segment === '.' || segment === '..') throw new ApiClientError('VALIDATION', `Parâmetro inválido: ${key}`, 0);
    return encodeURIComponent(segment);
  });
  const search = new URLSearchParams(
    Object.entries(q)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  if (search) url += `?${search}`;

  const headers = new Headers();
  if (body !== undefined) headers.set('content-type', 'application/json');
  let res: Response;
  try {
    res = await fetch(url, { method: route.method, headers, body: body === undefined ? undefined : JSON.stringify(body), keepalive: init?.keepalive });
  } catch {
    throw new ApiClientError('INTERNAL', 'Sem conexão com o servidor', 0);
  }

  const json: unknown = res.status === 204 ? null : await res.json().catch(() => undefined);
  if (!res.ok) {
    if ((res.status === 401 || res.status === 403) && !isPublic(String(name))) authFailure?.(res.status);
    const parsed = ApiErrorSchema.safeParse(json);
    if (parsed.success) throw new ApiClientError(parsed.data.error.code, parsed.data.error.message, res.status);
    throw new ApiClientError('INTERNAL', `Resposta inesperada da API (${res.status})`, res.status);
  }
  const ok = route.response.safeParse(json);
  if (!ok.success) throw new ApiClientError('INTERNAL', `Resposta fora do contrato em ${String(name)}`, res.status);
  return ok.data as z.infer<Routes[K]['response']>;
}
