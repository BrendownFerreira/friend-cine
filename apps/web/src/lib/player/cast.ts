// Google Cast sob demanda: sem Chrome, sem aparelho ou sem rede, o botão simplesmente não aparece.
const SDK = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
const RECEIVER = 'CC1AD845';

/* eslint-disable @typescript-eslint/no-explicit-any */
type G = { cast?: any; chrome?: any; __onGCastApiAvailable?: (ok: boolean) => void };

/** Carrega o SDK e avisa `onAvailable(true|false)` quando há (ou deixa de haver) aparelho. Devolve a função que desliga. */
export function initCast(onAvailable: (available: boolean) => void): () => void {
  const g = window as unknown as G;
  let off = () => {};
  g.__onGCastApiAvailable = (ok) => {
    if (!ok || !g.cast?.framework) return;
    try {
      const ctx = g.cast.framework.CastContext.getInstance();
      ctx.setOptions({ receiverApplicationId: RECEIVER, autoJoinPolicy: g.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
      const type = g.cast.framework.CastContextEventType.CAST_STATE_CHANGED;
      const handler = (e: { castState: string }) => onAvailable(e.castState !== 'NO_DEVICES_AVAILABLE');
      ctx.addEventListener(type, handler);
      off = () => ctx.removeEventListener(type, handler);
      handler({ castState: ctx.getCastState() });
    } catch {
      onAvailable(false);
    }
  };
  if (!document.querySelector(`script[src="${SDK}"]`)) {
    const s = document.createElement('script');
    s.src = SDK;
    s.async = true;
    s.onerror = () => onAvailable(false);
    document.head.append(s);
  } else if (g.cast?.framework) g.__onGCastApiAvailable(true);
  return () => {
    off();
    delete g.__onGCastApiAvailable;
  };
}

/** Abre o seletor de aparelho e manda a URL absoluta do master, já na posição atual. */
export async function castTo(masterUrl: string, title: string, currentTime: number): Promise<void> {
  const g = window as unknown as G;
  const ctx = g.cast.framework.CastContext.getInstance();
  await ctx.requestSession();
  const info = new g.chrome.cast.media.MediaInfo(new URL(masterUrl, location.href).href, 'application/x-mpegurl');
  info.metadata = new g.chrome.cast.media.GenericMediaMetadata();
  info.metadata.title = title;
  const req = new g.chrome.cast.media.LoadRequest(info);
  req.currentTime = currentTime;
  await ctx.getCurrentSession().loadMedia(req);
}

/** Avisa quando uma sessão de transmissão começa (true) ou termina (false). Devolve a função que desliga. */
export function onCastSession(cb: (active: boolean) => void): () => void {
  const f = (window as unknown as G).cast?.framework;
  if (!f) return () => {};
  const ctx = f.CastContext.getInstance();
  const type = f.CastContextEventType.SESSION_STATE_CHANGED;
  const handler = (e: { sessionState: string }) => {
    if (e.sessionState === 'SESSION_STARTED' || e.sessionState === 'SESSION_RESUMED') cb(true);
    else if (e.sessionState === 'SESSION_ENDED') cb(false);
  };
  ctx.addEventListener(type, handler);
  if (ctx.getCurrentSession()) cb(true);
  return () => ctx.removeEventListener(type, handler);
}

/** Repassa play, pausa e posição ao Chromecast da sessão ativa (só age quando o receptor está conectado). */
export function castRemote() {
  const f = (window as unknown as G).cast.framework;
  const player = new f.RemotePlayer();
  const ctl = new f.RemotePlayerController(player);
  return {
    sync(playing: boolean, time: number) {
      if (!player.isConnected) return;
      if (player.isPaused === playing) ctl.playOrPause();
      if (Math.abs(player.currentTime - time) > 1.5) {
        player.currentTime = time;
        ctl.seek();
      }
    },
  };
}
