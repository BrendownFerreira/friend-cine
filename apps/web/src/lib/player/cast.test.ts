// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { castTo } from './cast';

// window.cast e window.chrome de mentira: guardam o MediaInfo e o pedido que o Chromecast receberia
type Info = { contentId: string; contentType: string; metadata?: { title: string } };
const infos: Info[] = [];
const pedidos: { currentTime: number }[] = [];

beforeEach(() => {
  infos.length = pedidos.length = 0;
  class MediaInfo {
    metadata?: { title: string };
    constructor(
      public contentId: string,
      public contentType: string,
    ) {
      infos.push(this);
    }
  }
  class LoadRequest {
    currentTime = 0;
    constructor(public media: unknown) {
      pedidos.push(this);
    }
  }
  vi.stubGlobal('cast', { framework: { CastContext: { getInstance: () => ({ requestSession: async () => {}, getCurrentSession: () => ({ loadMedia: async () => {} }) }) } } });
  vi.stubGlobal('chrome', { cast: { media: { MediaInfo, LoadRequest, GenericMediaMetadata: class {} } } });
});
afterEach(() => vi.unstubAllGlobals());

describe('castTo', () => {
  it('o cast manda o master absoluto na origem da aba, com o token, e sem depender de cookie', async () => {
    await castTo('/api/v1/playables/12/master.m3u8?t=tok.sig', 'Filme', 30);
    const [info] = infos;
    const [pedido] = pedidos;
    expect(info!.contentId).toBe(`${location.origin}/api/v1/playables/12/master.m3u8?t=tok.sig`);
    expect(info!.contentType).toBe('application/x-mpegurl');
    expect(pedido!.currentTime).toBe(30);
  });
});
