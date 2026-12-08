/** Legenda que já nasce ligada: a que o master marca com DEFAULT=YES (o servidor já aplicou a regra do Padrão e a reserva), senão nenhuma (-1). */
export function initialSubtitle(tracks: { forced?: boolean; default?: boolean }[]): number {
  return tracks.findIndex((t) => t.default);
}

/** Legenda que a tecla C liga: a primeira não forçada (a completa); só havendo forçada, ela; sem faixas, -1. */
export function completeSubtitle(tracks: { forced?: boolean }[]): number {
  const i = tracks.findIndex((t) => !t.forced);
  return i >= 0 ? i : tracks.length ? 0 : -1;
}
