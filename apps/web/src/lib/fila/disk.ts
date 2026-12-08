import { formatGb, isLowDisk } from '@friend-cine/shared';

/** Texto do aviso de disco baixo; `null` quando o disco está bom ou não foi lido. */
export const stripText = (d: { free: number | null; reserve: number }): string | null =>
  d.free !== null && isLowDisk(d)
    ? `Conversões paradas: pouco espaço no disco (${formatGb(d.free)} livres, reserva de ${formatGb(d.reserve)}).`
    : null;
