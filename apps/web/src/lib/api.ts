import { ACTOR_HEADER, ApiErrorSchema, routes, type ErrorCode } from '@friend-cine/shared';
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
  const route: { method: string; path: string; response: z.ZodType } = routes[name];
  const { params, query, body } = input as { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown };

  let url = route.path.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(String(params?.[key])));
  const search = new URLSearchParams(
    Object.entries(query ?? {})
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  if (search) url += `?${search}`;

  const headers = new Headers({ [ACTOR_HEADER]: get(nickname) });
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
