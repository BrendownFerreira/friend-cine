import type { PlayerAdapter } from '../sala/sync';

const events = { play: 'play', pause: 'pause', seeked: 'seeked', waiting: 'waiting', playing: 'playing', ended: 'ended', canplay: 'canplay' } as const;

/** Liga o <video> ao contrato da Sala. */
export function createPlayerAdapter(video: HTMLVideoElement): PlayerAdapter {
  return {
    getTime: () => video.currentTime,
    isPaused: () => video.paused,
    isEnded: () => video.ended,
    // só o autoplay bloqueado sobe (a sincronia o mostra); interrupção por novo load ou pause não é erro
    play: () => video.play().catch((e) => { if (e?.name === 'NotAllowedError') throw e; }),
    pause: () => video.pause(),
    seek: (t) => {
      video.currentTime = t;
    },
    setRate: (r) => {
      video.playbackRate = r;
    },
    on: (event, cb) => {
      video.addEventListener(events[event], cb);
      return () => video.removeEventListener(events[event], cb);
    },
  };
}
