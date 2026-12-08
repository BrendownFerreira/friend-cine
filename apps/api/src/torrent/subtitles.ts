import { normalizeLanguage } from '@friend-cine/shared';

const MARKERS = new Set(['forced', 'sdh', 'cc']);
const LANG_TOKEN = /^[a-z]{2,3}(?:[-_][a-z]{2,3})?$/i;
const isLang = (t: string) => LANG_TOKEN.test(t) && normalizeLanguage(t) !== 'und';

const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1);
const stripExt = (name: string) => name.replace(/\.[^./\\ ]{1,5}$/, '');

/**
 * Idioma pelo nome do arquivo (`Filme.pt-BR.srt` → `pt-BR`, `Filme.por.srt` → `por`); sem idioma: `und`.
 * Procura de trás para frente: o idioma fica no fim do nome.
 * shortcut: qualquer palavra de 3 letras vale como código (`normalizeLanguage` não tem lista), então "Filme The.srt" dá `the`; trocar por lista ISO se incomodar.
 */
export function languageFromName(filename: string): string {
  const tokens = stripExt(baseName(filename)).split(/[.\s[\]()]+/).filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i]!;
    if (isLang(t)) return normalizeLanguage(t);
    // `Filme-pt`, `Filme_eng`: o idioma colado por - ou _
    for (const part of t.split(/[-_]/).reverse()) if (part !== t && isLang(part)) return normalizeLanguage(part);
  }
  return 'und';
}

/** Nome sem a extensão e sem os componentes finais de idioma ou marcador (`forced`, `sdh`, `cc`), em minúsculas. */
function pairKey(name: string): string {
  const parts = stripExt(baseName(name)).toLowerCase().split('.');
  while (parts.length > 1 && (MARKERS.has(parts[parts.length - 1]!) || isLang(parts[parts.length - 1]!))) parts.pop();
  return parts.join('.');
}

/**
 * Id do vídeo → ids das legendas dele. Casa pelo nome-base; com um vídeo só, todas as legendas são dele.
 * Todo vídeo aparece no mapa (lista vazia quando nenhuma legenda casou).
 */
export function pairSubtitles(
  videos: { id: number; name: string }[], subs: { id: number; name: string }[],
): Map<number, number[]> {
  if (videos.length === 1) return new Map([[videos[0]!.id, subs.map((s) => s.id)]]);
  const bySub = subs.map((s) => ({ id: s.id, key: pairKey(s.name) }));
  return new Map(videos.map((v) => {
    const key = stripExt(baseName(v.name)).toLowerCase();
    return [v.id, bySub.filter((s) => s.key === key).map((s) => s.id)];
  }));
}
