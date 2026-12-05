// Códigos de 2 letras comuns → 3 letras (variante B, a que o mkv usa: fre, ger, chi).
const TWO_TO_THREE: Record<string, string> = {
  pt: 'por', en: 'eng', es: 'spa', fr: 'fre', it: 'ita', de: 'ger', ja: 'jpn', ko: 'kor', zh: 'chi', ru: 'rus',
};

/** Código de 3 letras minúsculo; `pt-BR`, `pob` etc. viram `por`. Vazio ou inválido vira `und`. */
export function normalizeLanguage(code: string | null | undefined): string {
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if (base === 'pob') return 'por';
  if (/^[a-z]{3}$/.test(base)) return base;
  return TWO_TO_THREE[base] ?? 'und';
}
