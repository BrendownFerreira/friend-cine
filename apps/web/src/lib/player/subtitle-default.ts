/** Legenda que já nasce ligada: a forçada (sempre), senão a marcada como padrão, senão nenhuma (-1). */
export function initialSubtitle(tracks: { forced?: boolean; default?: boolean }[]): number {
  const forced = tracks.findIndex((t) => t.forced);
  return forced >= 0 ? forced : tracks.findIndex((t) => t.default);
}
