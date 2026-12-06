import type { PlayerAdapter } from '../sala/sync';

const events = { play: 'play', pause: 'pause', seeked: 'seeked', waiting: 'waiting', playing: 'playing' } as const;

/** Liga o <video> ao contrato da Sala. */
export function createPlayerAdapter(video: HTMLVideoElement): PlayerAdapter {
  return {
    getTime: () => video.currentTime,
    isPaused: () => video.paused,
    play: () => video.play(),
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
