import { z } from 'zod';

// Códigos de 2 letras comuns → 3 letras (variante B, a que o mkv usa: fre, ger, chi).
const TWO_TO_THREE: Record<string, string> = {
  pt: 'por', en: 'eng', es: 'spa', fr: 'fre', it: 'ita', de: 'ger', ja: 'jpn', ko: 'kor', zh: 'chi', ru: 'rus',
};

/** Idiomas oferecidos primeiro nos seletores. */
export const COMMON_LANGUAGES: readonly string[] = ['pt-BR', 'pt-PT', 'en', 'es-419', 'es-ES', 'fr', 'it', 'de', 'ja', 'ko', 'zh', 'ru'];

/** Idioma editável: base de 2 a 3 letras, região opcional (2 letras ou 3 dígitos); guarda a forma canônica (`pt-br` vira `pt-BR`). */
export const LanguageCodeSchema: z.ZodType<string> = z
  .string()
  .regex(/^[a-z]{2,3}(-([a-z]{2}|\d{3}))?$/i, 'Idioma inválido')
  .transform((v) => (v.includes('-') ? (Intl.getCanonicalLocales(v)[0] ?? v) : v.toLowerCase())); // sem região fica como veio (`por` não vira `pt`)

/** `pt-BR`/`pob` ficam `pt-BR`; o resto vira 3 letras minúsculas (`pt` vira `por`). Vazio ou inválido vira `und`. */
export function normalizeLanguage(code: string | null | undefined): string {
  if (/^(pt[-_]br|pob)$/i.test((code ?? '').trim())) return 'pt-BR';
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if (/^[a-z]{3}$/.test(base)) return base;
  return TWO_TO_THREE[base] ?? 'und';
}
