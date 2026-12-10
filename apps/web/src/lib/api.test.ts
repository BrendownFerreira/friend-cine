import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiCall } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('apiCall', () => {
  it('monta o caminho, não manda x-actor e valida a resposta', async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: 'ok', uptime: 1, version: '3', tmdbAvailable: false, hwEncoder: null, dbDriver: 'sqlite', mediaServer: 'up' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiCall('health', {});
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(new Headers((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).get('x-actor')).toBeNull();

    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: 'NOT_FOUND', message: 'x' } }, { status: 404 }));
    await expect(apiCall('getTitle', { params: { id: 7 } })).rejects.toThrow();
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/titles/7');
    expect(new Headers(init.headers).get('x-actor')).toBeNull();
  });

  it('keepalive vai para o fetch', async () => {
    const fetchMock = vi.fn(async () => Response.json({ items: [], hidden: [], now: '2026-12-09T10:00:00.000Z' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiCall('getProgress', { query: { account: 1 } }, { keepalive: true });
    await apiCall('getProgress', { query: { account: 1 } });
    const init = (i: number) => (fetchMock.mock.calls[i] as unknown as [string, RequestInit])[1];
    expect(init(0).keepalive).toBe(true);
    expect(init(1).keepalive).toBeUndefined();
  });

  it('PUT manda o corpo em JSON', async () => {
    const fetchMock = vi.fn(async () => Response.json({ items: [], hidden: [], now: '2026-12-09T10:00:00.000Z' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiCall('syncProgress', { query: { account: 1 }, body: { items: [], hidden: [{ titleId: 7, hiddenAt: null, changedAt: '2026-12-09T10:00:00.000Z' }] } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/progress?account=1');
    expect(init.method).toBe('PUT');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ items: [], hidden: [{ titleId: 7, hiddenAt: null, changedAt: '2026-12-09T10:00:00.000Z' }] });
  });

  it('erro no formato único vira ApiClientError', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'NOT_FOUND', message: 'Título não encontrado' } }, { status: 404 }));
    const err = await apiCall('getTitle', { params: { id: 7 } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'Título não encontrado', status: 404 });
  });

  it.each([
    ['getTitle', { params: { id: '..' } }],
    ['getTitle', { params: { id: '7/../8' } }],
    ['getTitle', { params: {} }],
    ['activateVersion', { params: { id: 1, slot: '4k' } }],
    ['listTitles', { query: { page: 'x' } }],
  ])('%s com entrada inválida é recusada antes do fetch', async (name, input) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const err = await apiCall(name as 'getTitle', input as never).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'VALIDATION', status: 0 });
    expect(err).toBeInstanceOf(ApiClientError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resposta fora do contrato (ZodError) vira ApiClientError INTERNAL com o status do HTTP', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ status: 'quebrado' }, { status: 200 }));
    const err = await apiCall('health', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ code: 'INTERNAL', status: 200 });
  });

  it('erro de rede vira ApiClientError INTERNAL com status 0', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    const err = await apiCall('health', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ code: 'INTERNAL', status: 0 });
  });

  it('query é opcional quando todos os campos têm padrão', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ items: [], total: 0 }));
    // type-check: sem `query` a chamada compila (svelte-check/tsc cobrem este arquivo)
    await expect(apiCall('listTitles', {})).resolves.toEqual({ items: [], total: 0 });
    // sem nenhum campo obrigatório no tipo, mas campos obrigatórios (tmdbSearch.q) continuam exigindo query
    // @ts-expect-error tmdbSearch exige query.q
    await apiCall('tmdbSearch', {}).catch(() => undefined);
  });
});
