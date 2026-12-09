import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaRecovery, MEDIA_DOWN_TEXT, MEDIA_RETRY_MS, mediaFailure, nextStep, renewSource } from './recovery';

describe('nextStep', () => {
  it('403 renova uma vez; o segundo 403 seguido vira erro', () => {
    expect(nextStep(mediaFailure(403), false)).toBe('renew');
    expect(nextStep(mediaFailure(403), true)).toBe('error');
  });
  it('503 espera e tenta de novo, com o texto do servidor fora do ar', () => {
    expect(nextStep(mediaFailure(503), false)).toBe('wait');
    expect(MEDIA_DOWN_TEXT).toBe('O servidor de vídeo está fora do ar');
    expect(MEDIA_RETRY_MS).toBe(15_000);
  });
  it('outros erros e erro sem status seguem as tentativas de hoje', () => {
    for (const s of [404, 500, undefined]) expect(nextStep(mediaFailure(s), false)).toBe('retry');
  });
});

// o Player liga o controle ao hls.js; aqui os ganchos são de mentira e contam cada chamada
describe('createMediaRecovery', () => {
  let src: string;
  let pos: number;
  let renew: ReturnType<typeof vi.fn<() => Promise<void>>>;
  const calls = { resumeAt: [] as number[], reload: 0, down: 0, error: 0, retry: 0 };
  const make = (withRenew = true) =>
    createMediaRecovery({
      renew: withRenew ? renew : undefined,
      position: () => pos,
      source: () => src,
      resumeAt: (t) => calls.resumeAt.push(t),
      reload: () => calls.reload++,
      down: () => calls.down++,
      error: () => calls.error++,
    });
  const retry = () => calls.retry++;

  beforeEach(() => {
    vi.useFakeTimers();
    src = '/api/v1/playables/12/master.m3u8?t=velho';
    pos = 1234.5;
    renew = vi.fn(async () => {});
    Object.assign(calls, { resumeAt: [], reload: 0, down: 0, error: 0, retry: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it('403: pede um link novo uma vez, guarda a posição e recarrega a mesma fonte', async () => {
    const r = make();
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(calls).toMatchObject({ resumeAt: [1234.5], reload: 1, error: 0, retry: 0 });
  });

  it('403 de novo antes de qualquer pedaço chegar: erro, sem outro pedido de link', async () => {
    const r = make();
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(calls.error).toBe(1);
    expect(calls.reload).toBe(1);
  });

  it('um pedaço que chega depois da renovação libera uma renovação nova', async () => {
    const r = make();
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    r.buffered();
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(renew).toHaveBeenCalledTimes(2);
    expect(calls.error).toBe(0);
  });

  it('"Tentar de novo" depois do erro libera uma renovação', async () => {
    const r = make();
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    r.handle(403, retry);
    r.reset();
    r.handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it('se o link novo trocou a fonte, quem recarrega é a troca (sem um segundo reload)', async () => {
    renew.mockImplementation(async () => {
      src = '/api/v1/playables/12/master.m3u8?t=novo';
    });
    make().handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.resumeAt).toEqual([1234.5]);
    expect(calls.reload).toBe(0);
  });

  it('renovação que falha vira erro, sem recarregar', async () => {
    renew.mockRejectedValue(new Error('sem sessão'));
    make().handle(403, retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toMatchObject({ error: 1, reload: 0 });
  });

  it('sem a função de renovar, o 403 vira o erro na hora', () => {
    make(false).handle(403, retry);
    expect(calls).toMatchObject({ error: 1, retry: 0 });
  });

  it('503: mostra o aviso e recarrega na posição a cada MEDIA_RETRY_MS, sem pedir link', async () => {
    const r = make();
    r.handle(503, retry);
    expect(calls.down).toBe(1);
    await vi.advanceTimersByTimeAsync(MEDIA_RETRY_MS - 1);
    expect(calls.reload).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toMatchObject({ resumeAt: [1234.5], reload: 1 });
    r.handle(503, retry); // o servidor ainda está fora: nova espera, um recarregamento por volta
    await vi.advanceTimersByTimeAsync(MEDIA_RETRY_MS * 3);
    expect(calls.reload).toBe(2);
    expect(renew).not.toHaveBeenCalled();
  });

  it('desligar cancela a espera do 503', async () => {
    const r = make();
    r.handle(503, retry);
    r.dispose();
    await vi.advanceTimersByTimeAsync(MEDIA_RETRY_MS * 2);
    expect(calls.reload).toBe(0);
  });

  it('outros erros chamam a regra de tentativas do Player', () => {
    for (const s of [404, 500, undefined]) make().handle(s, retry);
    expect(calls).toMatchObject({ retry: 3, error: 0, down: 0 });
    expect(renew).not.toHaveBeenCalled();
  });
});

describe('renewSource', () => {
  type Source = { role: string; masterUrl: string | null; thumbsUrl: string | null };
  type Detail = { playable: { id: number }; sources: Source[] };
  const detail = (id: number, t: string, master: string | null = `/api/v1/playables/${id}/master.m3u8?t=${t}`): Detail => ({
    playable: { id },
    sources: [{ role: 'original', masterUrl: master, thumbsUrl: `/s/${t}/${id}/1/thumbs/thumbs.vtt` }],
  });

  it('troca só os links, no mesmo objeto da fonte que toca, e pede o detalhe uma vez', async () => {
    const current = detail(12, 'velho');
    const source = current.sources[0]!;
    const load = vi.fn(async () => detail(12, 'novo'));
    await renewSource(() => current, load);
    expect(load).toHaveBeenCalledExactlyOnceWith(12);
    expect(current.sources[0]).toBe(source);
    expect(source).toEqual({ role: 'original', masterUrl: '/api/v1/playables/12/master.m3u8?t=novo', thumbsUrl: '/s/novo/12/1/thumbs/thumbs.vtt' });
  });

  it('o detalhe novo sem master (versão saiu do ar) recusa e não toca na fonte', async () => {
    const current = detail(12, 'velho');
    await expect(renewSource(() => current, async () => detail(12, 'novo', null))).rejects.toThrow();
    expect(current.sources[0]!.masterUrl).toContain('t=velho');
  });

  it('a sala trocou de vídeo durante o pedido: o link novo não vai para o vídeo de agora', async () => {
    let current = detail(12, 'velho');
    await renewSource(
      () => current,
      async () => {
        current = detail(13, 'outro');
        return detail(12, 'novo');
      },
    );
    expect(current.sources[0]!.masterUrl).toContain('t=outro');
  });
});
