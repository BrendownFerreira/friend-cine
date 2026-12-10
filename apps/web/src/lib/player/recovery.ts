import { pickRoomSource } from '../titulo/playable-state';

export const MEDIA_DOWN_TEXT = 'O servidor de vídeo está fora do ar';
export const MEDIA_RETRY_MS = 15_000;

export type MediaFailure = 'expired' | 'down' | 'other';
export type MediaStep = 'renew' | 'wait' | 'retry' | 'error';

/** 403: link vencido, adulterado ou revogado; 503: o servidor de vídeo não está no ar (a API responde `MEDIA_UNAVAILABLE`). */
export const mediaFailure = (status: number | undefined): MediaFailure => (status === 403 ? 'expired' : status === 503 ? 'down' : 'other');

export function nextStep(failure: MediaFailure, renewed: boolean): MediaStep {
  if (failure === 'expired') return renewed ? 'error' : 'renew';
  return failure === 'down' ? 'wait' : 'retry';
}

type Hooks = {
  /** Pede um link novo e o põe na fonte; sem ela, o 403 vira erro. */
  renew?: () => Promise<void>;
  position: () => number;
  /** Fonte de agora: se a renovação a trocou, a troca já recarrega o vídeo. */
  source: () => string;
  /** Posição que o próximo carregamento retoma. */
  resumeAt: (time: number) => void;
  reload: () => void;
  down: () => void;
  error: () => void;
};

/** Decide o que fazer com um erro fatal de rede do hls.js: renovar o link (uma vez até um pedaço chegar), esperar o servidor, ou deixar para a regra de tentativas do Player. */
export function createMediaRecovery(h: Hooks) {
  let renewed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function renew(renewFn: () => Promise<void>) {
    const at = h.position();
    const before = h.source();
    renewed = true;
    h.resumeAt(at);
    try {
      await renewFn();
    } catch {
      return h.error();
    }
    if (h.source() === before) h.reload();
  }

  return {
    handle(status: number | undefined, retry: () => void) {
      // sem como renovar, o 403 não tem volta: o mesmo que um segundo 403 seguido
      const step = nextStep(mediaFailure(status), renewed || (status === 403 && !h.renew));
      if (step === 'renew') void renew(h.renew!);
      else if (step === 'wait') {
        h.down();
        clearTimeout(timer);
        timer = setTimeout(() => {
          h.resumeAt(h.position());
          h.reload();
        }, MEDIA_RETRY_MS);
      } else if (step === 'retry') retry();
      else h.error();
    },
    /** Chegou um pedaço: o link serve, e um vencimento futuro pode renovar de novo. */
    buffered() {
      renewed = false;
    },
    /** "Tentar de novo": a pessoa escolheu, a renovação volta a valer. */
    reset() {
      renewed = false;
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}

type Source = { role: string; masterUrl: string | null; thumbsUrl: string | null };

/**
 * Renova o link do vídeo que toca. Troca só `masterUrl` e `thumbsUrl`, no mesmo objeto da fonte: se a página trocasse o
 * detalhe inteiro, o que depende dele recomeçaria (retomada pelo progresso salvo, play, rastreio).
 */
export async function renewSource<D extends { playable: { id: number }; sources: Source[] }>(read: () => D | null, load: (playableId: number) => Promise<D>): Promise<void> {
  const id = read()?.playable.id;
  if (id === undefined) return;
  const fresh = pickRoomSource((await load(id)).sources);
  if (!fresh) throw new Error('O vídeo não tem mais versão pronta');
  const now = read();
  if (now?.playable.id !== id) return; // a sala trocou de vídeo no meio: o link novo é de outro
  const source = pickRoomSource(now.sources);
  if (!source) return;
  source.masterUrl = fresh.masterUrl;
  source.thumbsUrl = fresh.thumbsUrl;
}
