export type Suggestion = { label: string; hint?: string };

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Compara sem acento e sem diferença de caixa. */
export const sameChip = (a: string, b: string): boolean => fold(a.trim()) === fold(b.trim());

/** Sugestões que casam com o texto (dobrado, sem acento), sem as já escolhidas; "Criar" no fim quando nada casa exato. */
export function chipOptions(
  text: string,
  chosen: string[],
  suggestions: Suggestion[],
  allowCreate: boolean
): { label: string; hint?: string; create: boolean }[] {
  const t = text.trim();
  const f = fold(t);
  const free = suggestions.filter((s) => !chosen.some((c) => sameChip(c, s.label)) && fold(s.label).includes(f));
  const out = free.map((s) => ({ ...s, create: false }));
  const exists = chosen.some((c) => sameChip(c, t)) || suggestions.some((s) => sameChip(s.label, t));
  if (allowCreate && t && !exists) out.push({ label: t, create: true });
  return out;
}
