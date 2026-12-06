// Escolha do nível do "Auto": sempre a mais alta; o tamanho da tela nunca limita.
export type AbrInput = {
  levels: { height: number; bitrate: number }[];
  /** índice (em `levels`) do nível atual; -1 antes de começar */
  current: number;
  /** segundos de vídeo já guardados à frente */
  bufferAhead: number;
  waiting: boolean;
  /** nível fixado pela pessoa, ou null no Auto */
  pinned: number | null;
};

const LOW_BUFFER = 3;
const HIGH_BUFFER = 10;

export function decideLevel({ levels, current, bufferAhead, waiting, pinned }: AbrInput): number {
  if (pinned !== null) return pinned;
  // índices do mais baixo ao mais alto
  const order = levels.map((_, i) => i).sort((a, b) => levels[a]!.height - levels[b]!.height || levels[a]!.bitrate - levels[b]!.bitrate);
  const pos = order.indexOf(current);
  if (pos < 0) return order[order.length - 1] ?? -1;
  if (waiting && bufferAhead <= LOW_BUFFER) return order[Math.max(0, pos - 1)]!;
  if (bufferAhead >= HIGH_BUFFER) return order[Math.min(order.length - 1, pos + 1)]!;
  return current;
}
