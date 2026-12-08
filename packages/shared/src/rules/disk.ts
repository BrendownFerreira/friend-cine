export const GB = 1024 ** 3;

type DiskState = { free: number | null; reserve: number; committed: number };

/** `3.2 * GB` → `3,2 GB`; `10 * GB` → `10 GB`. */
export const formatGb = (bytes: number): string => `${(Math.round((bytes / GB) * 10) / 10).toString().replace('.', ',')} GB`;

/** Quanto falta para caber `extra` bytes mantendo a reserva; sem leitura do disco, nada falta. */
export const missingBytes = (d: DiskState, extra: number): number =>
  d.free === null ? 0 : Math.max(0, d.reserve + d.committed + extra - d.free);

/** Disco abaixo da reserva (a conversão só faz `probe` até voltar). */
export const isLowDisk = (d: { free: number | null; reserve: number }): boolean => d.free !== null && d.free < d.reserve;

export const noSpaceMessage = (missing: number, reserve: number): string =>
  `Sem espaço no servidor: faltam ${formatGb(missing)} (o servidor guarda ${formatGb(reserve)} de reserva)`;
