/** Legenda que já nasce ligada: a que o master marca com DEFAULT=YES (o servidor já aplicou a regra do Padrão e a reserva), senão nenhuma (-1). */
export function initialSubtitle(tracks: { forced?: boolean; default?: boolean }[]): number {
  return tracks.findIndex((t) => t.default);
}
