import { ACTOR_HEADER, ApiErrorSchema, encodeActor, routes, type ErrorCode } from '@friend-cine/shared';
import { get } from 'svelte/store';
import type { z } from 'zod';
import { nickname } from './nickname';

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
type InputOf<K extends keyof Routes, F extends 'params' | 'query' | 'body'> = Routes[K] extends Record<F, infer S extends z.ZodType>
  ? { [P in F]: z.input<S> }
  : { [P in F]?: never };
type CallInput<K extends keyof Routes> = InputOf<K, 'params'> & InputOf<K, 'query'> & InputOf<K, 'body'>;

/** Chama uma rota do contrato: monta o caminho, envia o apelido e valida a resposta com o schema. */
export async function apiCall<K extends keyof Routes>(name: K, input: CallInput<K>): Promise<z.infer<Routes[K]['response']>> {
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

  const headers = new Headers({ [ACTOR_HEADER]: encodeActor(get(nickname)) });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const res = await fetch(url, { method: route.method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

  const json: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const parsed = ApiErrorSchema.safeParse(json);
    if (parsed.success) throw new ApiClientError(parsed.data.error.code, parsed.data.error.message, res.status);
    throw new ApiClientError('INTERNAL', `Resposta inesperada da API (${res.status})`, res.status);
  }
  return route.response.parse(json) as z.infer<Routes[K]['response']>;
}
