/** Aplica a faixa devolvida pela API; só uma faixa por arquivo de origem é a padrão, então marcar uma desmarca as outras. */
export function applyTrackUpdate<T extends { id: number; sourceId: number; isDefault: boolean }>(list: T[], updated: T): T[] {
  return list.map((t) => (t.id === updated.id ? updated : updated.isDefault && t.sourceId === updated.sourceId ? { ...t, isDefault: false } : t));
}

/**
 * Troca de idioma em rajada (setas num select fechado): um PATCH por vez e só a última escolha vai depois.
 * A decisão "rótulo vazio?" é tomada no começo da rajada: faixa sem rótulo e sem rascunho leva o nome do idioma
 * em cada PATCH (o rótulo final é o do último idioma); rótulo do dono, ou rascunho, nunca é tocado.
 */
export function languageChanger(
  current: () => { language: string; label: string | null },
  send: (patch: { language: string; label?: string }) => Promise<void>,
): (code: string) => Promise<void> {
  let fill = false;
  let burst: Promise<void> | null = null;
  const queue = latestOnly(async (code: string) => {
    if (code !== current().language) await send(fill ? { language: code, label: languageName(code) } : { language: code });
  });
  return (code) => {
    if (!burst) fill = current().label === null;
    const p = queue(code);
    if (p !== burst) {
      burst = p;
      const end = () => void (burst === p && (burst = null));
      p.then(end, end);
    }
    return p;
  };
}

/** Aviso do Confirm de apagar uma fonte: as legendas enviadas para ela saem junto (a API as apaga). Vazio quando não há nenhuma. */
export function uploadedSubtitlesNote(tracks: { sourceId: number; streamIndex: number | null }[], sourceId: number): string {
  const n = tracks.filter((t) => t.streamIndex === null && t.sourceId === sourceId).length;
  if (n === 0) return '';
  return n === 1 ? ' A legenda enviada para este arquivo também será apagada.' : ` As ${n} legendas enviadas para este arquivo também serão apagadas.`;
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

/** Um envio por vez: escolhas feitas durante o voo viram uma só pendente (a última), enviada quando o envio termina. A promessa resolve ao fim de toda a fila. */
export function latestOnly<T>(send: (value: T) => Promise<void>): (value: T) => Promise<void> {
  let loop: Promise<void> | null = null;
  let pending: { value: T } | null = null;
  return (value) => {
    if (loop) {
      pending = { value };
      return loop;
    }
    loop = (async () => {
      try {
        for (let next: { value: T } | null = { value }; next; next = pending) {
          pending = null;
          await send(next.value);
        }
      } finally {
        loop = null;
      }
    })();
    return loop;
  };
}
