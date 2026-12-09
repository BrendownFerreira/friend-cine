// Links assinados de mídia: /s/<token>/<playable>/<caminho>, um token por pessoa (sessão) e por vídeo (prefixo "<playable>/").
// O master continua na API, com o mesmo token na consulta (?t=), e as linhas dele reusam esse token.
import { masterPath } from '@friend-cine/shared';
import { linkExpiry, signToken, verifyToken, type SigningKey, type VerifyResult } from './token.js';

export { linkExpiry };

export interface MediaLink {
  /** token do vídeo inteiro, o mesmo para todo pedido deste link */
  token(playableId: number): string;
  /** caminho relativo à pasta de mídia ("<playable>/...") → link assinado */
  url(rel: string): string;
  /** endereço do master da fonte, relativo à API, com o token na consulta */
  master(s: { id: number; playableId: number; role: string }): string;
}

const VIDEO_ID = /^[1-9][0-9]*$/;

const safeDecode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * Troca o token do caminho (/s/<token>/...) e o valor de `t=` da consulta por ***. Compara depois de decodificar, porque o
 * roteador casa "/%73/..." com /s/* e o leitor da consulta lê "%74=" como t.
 */
export function redactMediaToken(url: string): string {
  const q = url.indexOf('?');
  const segs = (q < 0 ? url : url.slice(0, q)).split('/');
  if (segs.length > 2 && safeDecode(segs[1]!) === 's') segs[2] = '***';
  const query = q < 0 ? '' : url.slice(q).replace(/([?&])([^=&]*)=([^&]*)/g, (m, sep: string, k: string) => (safeDecode(k) === 't' ? `${sep}${k}=***` : m));
  return segs.join('/') + query;
}

export function createMediaLinks(o: { key: SigningKey; ttlS: number; publicUrl: string | null; now?: () => number; revoked?: ReadonlyMap<string, number> }) {
  const nowS = o.now ?? (() => Math.floor(Date.now() / 1000));
  const base = (o.publicUrl ?? '').replace(/\/+$/, '');
  const lines = (token: string) => (rel: string) => `${base}/s/${token}/${rel}`;
  return {
    /** os links de um pedido: a sessão vai no token (a revogação a recusa no Go) */
    forSession(sessionId: number): MediaLink {
      const tokens = new Map<number, string>();
      const token = (playableId: number) => {
        let t = tokens.get(playableId);
        if (!t) {
          t = signToken(o.key, { expiresAt: linkExpiry(nowS(), o.ttlS), prefix: `${playableId}/`, session: String(sessionId) });
          tokens.set(playableId, t);
        }
        return t;
      };
      return {
        token,
        url(rel) {
          const first = rel.split('/', 1)[0]!;
          if (!VIDEO_ID.test(first)) throw new Error('Caminho de mídia fora de um vídeo');
          return lines(token(Number(first)))(rel);
        },
        master: (s) => `${masterPath(s.playableId, s.role === 'original' ? undefined : s.id)}?t=${token(s.playableId)}`,
      };
    },
    /** para o master: as linhas reusam o token recebido */
    lines,
    /**
     * confere um token recebido (master e repasse) para ler `rel`, com a chave desta API e as sessões encerradas; link de vídeo
     * sempre leva a sessão: sem ela (o da sonda, que vai direto ao Go) não abre nada pela API
     */
    verify: (token: string, rel: string): VerifyResult => {
      const r = verifyToken(token, rel, [o.key], { now: nowS(), revoked: o.revoked });
      return r.reason === 'ok' && !r.session ? { reason: 'formato' } : r;
    },
  };
}

export type MediaLinks = ReturnType<typeof createMediaLinks>;
