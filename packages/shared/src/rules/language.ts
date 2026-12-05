const MAP: Record<string, string> = {
  pt: 'por', por: 'por', pob: 'por',
  en: 'eng', eng: 'eng',
  ja: 'jpn', jpn: 'jpn',
  es: 'spa', spa: 'spa',
};

/** Código ISO 639-2 de 3 letras; `pt-BR`, `pt_BR` etc. caem em `por`. Desconhecido vira `und`. */
export function normalizeLanguage(code: string | null | undefined): string {
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return MAP[base] ?? 'und';
}
