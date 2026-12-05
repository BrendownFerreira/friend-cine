import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiCall } from './api';
import { nickname } from './nickname';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});

afterEach(() => vi.unstubAllGlobals());

describe('apiCall', () => {
  it('monta o caminho, envia x-actor e valida a resposta', async () => {
    nickname.set('Ana');
    expect(store.get('friend-cine:nickname')).toBe('Ana');
    const fetchMock = vi.fn(async () => Response.json({ status: 'ok', uptime: 1, version: '3', tmdbAvailable: false, hwEncoder: null }));
    vi.stubGlobal('fetch', fetchMock);
    await apiCall('health', {});
    expect(fetchMock).toHaveBeenCalledOnce();

    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: 'NOT_FOUND', message: 'x' } }, { status: 404 }));
    await expect(apiCall('getTitle', { params: { id: 7 } })).rejects.toThrow();
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/titles/7');
    expect(new Headers(init.headers).get('x-actor')).toBe('Ana');
  });

  it('erro no formato único vira ApiClientError', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'NOT_FOUND', message: 'Título não encontrado' } }, { status: 404 }));
    const err = await apiCall('getTitle', { params: { id: 7 } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'Título não encontrado', status: 404 });
  });
});
