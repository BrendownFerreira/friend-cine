// Escolha do nível do "Auto": a mais alta que a banda já medida neste navegador aguenta (sem medida, a mais alta); o tamanho da
// tela nunca limita. Desce com o buffer quase vazio e a trava persistindo; sobe quando o buffer recuperou e a banda aguenta.
export type AbrInput = {
  levels: { height: number; bitrate: number }[];
  /** índice (em `levels`) do nível atual; -1 antes de começar */
  current: number;
  /** segundos de vídeo já guardados à frente */
  bufferAhead: number;
  /** há quanto tempo o vídeo está travado fora de um seek; 0 se não está */
  stalledMs: number;
  /** o vídeo está buscando uma posição: a espera do seek não é falta de banda */
  seeking: boolean;
  /** estimativa de banda do hls.js, em bits por segundo */
  bandwidthEstimate: number;
  /** tempo desde a última descida; Infinity se nunca desceu */
  msSinceDown: number;
  /** nível fixado pela pessoa, ou null no Auto */
  pinned: number | null;
};

const LOW_BUFFER = 3;
const STALL_MS = 1500;
const UP_BUFFER = 12;
const UP_BUFFER_ANY_BANDWIDTH = 30;
const UP_COOLDOWN_MS = 10_000;
// subir sem a banda aguentar, só pelo buffer cheio, fica vedado por este tempo depois de uma descida: senão quem tem a banda
// entre dois níveis sobe, esvazia o buffer e trava de novo, para sempre
const UP_ANY_BANDWIDTH_COOLDOWN_MS = 300_000;
const START_MARGIN = 0.8;

/** Nível de partida: o mais alto cuja taxa cabe na banda medida (com folga); sem medida, o mais alto; se nenhum cabe, o mais baixo. */
export function startLevel(levels: AbrInput['levels'], bandwidth: number): number {
  const order = levels.map((_, k) => k).sort((a, b) => levels[a]!.height - levels[b]!.height || levels[a]!.bitrate - levels[b]!.bitrate);
  if (!(bandwidth > 0)) return order[order.length - 1] ?? -1;
  return order.findLast((k) => levels[k]!.bitrate <= bandwidth * START_MARGIN) ?? order[0] ?? -1;
}

export function decideLevel(i: AbrInput): number {
  const { levels, current, bufferAhead, pinned } = i;
  if (pinned !== null) return pinned;
  // índices do mais baixo ao mais alto
  const order = levels.map((_, k) => k).sort((a, b) => levels[a]!.height - levels[b]!.height || levels[a]!.bitrate - levels[b]!.bitrate);
  const pos = order.indexOf(current);
  if (pos < 0) return order[order.length - 1] ?? -1;
  if (i.seeking) return current;
  if (i.stalledMs >= STALL_MS && bufferAhead <= LOW_BUFFER) return order[Math.max(0, pos - 1)]!;
  const up = order[Math.min(order.length - 1, pos + 1)]!;
  const bandOk = i.bandwidthEstimate >= levels[up]!.bitrate;
  if (bufferAhead >= UP_BUFFER && (bandOk || (bufferAhead >= UP_BUFFER_ANY_BANDWIDTH && i.msSinceDown >= UP_ANY_BANDWIDTH_COOLDOWN_MS)) && i.msSinceDown >= UP_COOLDOWN_MS) return up;
  return current;
}
