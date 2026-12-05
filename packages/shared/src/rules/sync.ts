export type Correction = { action: 'none' } | { action: 'rate'; rate: 0.95 | 1.05 } | { action: 'seek' };

/** `errorSeconds` = posição local − posição da sala (positivo: adiantado). */
export function decideCorrection(errorSeconds: number): Correction {
  const abs = Math.abs(errorSeconds);
  if (abs < 0.25) return { action: 'none' };
  if (abs <= 2) return { action: 'rate', rate: errorSeconds > 0 ? 0.95 : 1.05 };
  return { action: 'seek' };
}

export interface ClockSample {
  sentAt: number;
  serverAt: number;
  receivedAt: number;
}

/** Offset (ms) a somar ao relógio local para obter o do servidor, pela amostra de menor RTT. */
export function estimateClockOffset(samples: ClockSample[]): number {
  let best: { rtt: number; offset: number } | undefined;
  for (const s of samples) {
    const rtt = s.receivedAt - s.sentAt;
    if (!best || rtt < best.rtt) best = { rtt, offset: s.serverAt + rtt / 2 - s.receivedAt };
  }
  return best?.offset ?? 0;
}

export interface RoomClock {
  playing: boolean;
  /** segundos */
  position: number;
  /** ms, relógio do servidor */
  at: number;
  rate: number;
}

/** Posição atual da sala, em segundos. */
export function roomPosition(state: RoomClock, serverNow: number): number {
  return state.playing ? state.position + ((serverNow - state.at) / 1000) * state.rate : state.position;
}
