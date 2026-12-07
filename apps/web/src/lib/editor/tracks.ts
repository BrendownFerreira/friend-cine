/** Aplica a faixa devolvida pela API; só uma faixa por arquivo de origem é a padrão, então marcar uma desmarca as outras. */
export function applyTrackUpdate<T extends { id: number; sourceId: number; isDefault: boolean }>(list: T[], updated: T): T[] {
  return list.map((t) => (t.id === updated.id ? updated : updated.isDefault && t.sourceId === updated.sourceId ? { ...t, isDefault: false } : t));
}

/** Patch ao trocar o idioma: faixa sem rótulo passa a usar o nome do idioma; rótulo do dono nunca é tocado. */
export function languagePatch(track: { label: string | null }, language: string): { language: string; label?: string } {
  return track.label === null ? { language, label: languageName(language) } : { language };
}

/** "pt-BR" vira "Português (Brasil)"; código desconhecido volta como veio. */
export function languageName(code: string): string {
  if (code === 'und') return 'Indefinido';
  try {
    const name = new Intl.DisplayNames(['pt-BR'], { type: 'language' }).of(code);
    return name ? name.charAt(0).toLocaleUpperCase('pt-BR') + name.slice(1) : code;
  } catch {
    return code;
  }
}
