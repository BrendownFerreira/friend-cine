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
