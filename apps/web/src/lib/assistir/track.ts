import type { PlayerAdapter } from '../sala/sync';
import { requestFlush, saveProgress } from './progress';

export const SAVE_EVERY_MS = 5000;

/** Grava a cada 5 s tocando, na pausa, ao esconder a aba ou sair da página (e aí pede o envio à conta), e ao parar (a função devolvida); só se a posição mudou. */
export function trackProgress(
  player: Pick<PlayerAdapter, 'getTime' | 'isPaused' | 'on'>,
  o: { titleId: number; playableId: number; duration: number | null },
): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;

  let last: number | null = null; // última posição gravada: sem andar, não regrava por cima de um registro mais novo de outra aba

  const save = () => {
    const position = player.getTime();
    if (!Number.isFinite(position) || position === last) return;
    last = position;
    saveProgress(o.titleId, { playableId: o.playableId, position, duration: o.duration });
  };
  const startClock = () => {
    timer ??= setInterval(save, SAVE_EVERY_MS);
  };
  const stopClock = () => {
    if (timer != null) clearInterval(timer);
    timer = null;
  };
  const onPause = () => {
    stopClock();
    save();
  };
  // sair da página ou esconder a aba é a última chance de a posição chegar à conta: grava e pede o envio na hora
  const leave = () => {
    save();
    requestFlush();
  };
  const onHide = () => {
    if (document.visibilityState === 'hidden') leave();
  };

  const offs = [player.on('play', startClock), player.on('playing', startClock), player.on('pause', onPause)];
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', onHide);
  if (!player.isPaused()) startClock();

  return () => {
    save();
    stopClock();
    offs.forEach((off) => off());
    window.removeEventListener('pagehide', leave);
    document.removeEventListener('visibilitychange', onHide);
  };
}
