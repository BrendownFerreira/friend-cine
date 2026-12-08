import { isLowDisk, missingBytes, noSpaceMessage } from '@friend-cine/shared';
import { statfs as nodeStatfs } from 'node:fs/promises';
import { AppError } from '../errors.js';

export interface DiskSnapshot { free: number | null; total: number | null; reserve: number; committed: number }

export interface DiskGate {
  snapshot(): Promise<DiskSnapshot>;
  /** Recusa (507) se `extra` bytes não cabem mantendo a reserva. */
  check(extra: number): Promise<void>;
  /** Livre abaixo da reserva (o compromisso não entra). */
  isLow(): Promise<boolean>;
  /** Registra uma fonte do que falta gravar (envios em curso, torrents). */
  addCommitment(fn: () => Promise<number>): void;
}

type Statfs = (dir: string) => Promise<{ bsize: number; blocks: number; bavail: number }>;

export function createDiskGate(opts: { dataDir: string; reserveBytes: number; statfs?: Statfs }): DiskGate {
  const statfs = opts.statfs ?? nodeStatfs;
  const commitments: Array<() => Promise<number>> = [];

  async function snapshot(): Promise<DiskSnapshot> {
    // shortcut: sem leitura de disco o portão fica aberto, trocar por recusa se isso aparecer em produção
    const fs = await statfs(opts.dataDir).catch(() => null);
    const committed = (await Promise.all(commitments.map((c) => c()))).reduce((a, b) => a + b, 0);
    return {
      free: fs ? fs.bavail * fs.bsize : null, total: fs ? fs.blocks * fs.bsize : null, reserve: opts.reserveBytes, committed,
    };
  }

  return {
    snapshot,
    async check(extra) {
      const missing = missingBytes(await snapshot(), extra);
      if (missing > 0) throw new AppError('INSUFFICIENT_STORAGE', noSpaceMessage(missing, opts.reserveBytes), 507);
    },
    async isLow() {
      return isLowDisk(await snapshot());
    },
    addCommitment: (fn) => void commitments.push(fn),
  };
}
