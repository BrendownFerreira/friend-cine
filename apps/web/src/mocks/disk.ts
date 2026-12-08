import { GB } from '@friend-cine/shared';

/** Disco do simulado; com `?disco=baixo` na URL o livre fica abaixo da reserva. */
export function mockDisk() {
  const baixo = new URLSearchParams(globalThis.location?.search ?? '').get('disco') === 'baixo';
  return { free: (baixo ? 6 : 120) * GB, total: 480 * GB, reserve: 10 * GB, committed: 0 };
}
