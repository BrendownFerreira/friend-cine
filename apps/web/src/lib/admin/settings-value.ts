/** Tipo de campo de uma configuração, pelo tipo do valor padrão (ou do atual, se o padrão é nulo). */
export type SettingKind = 'boolean' | 'number' | 'string' | 'json';

export function kindOf(s: { defaultValue: unknown; value: unknown }): SettingKind {
  const v = s.defaultValue ?? s.value;
  return typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : typeof v === 'string' ? 'string' : 'json';
}

/** O valor como aparece no campo de texto. */
export function toDraft(kind: SettingKind, value: unknown): string {
  if (kind === 'json') return JSON.stringify(value ?? null, null, 2);
  return value === null || value === undefined ? '' : String(value);
}

/** O que foi digitado vira valor, ou o motivo de não valer. */
export function parseDraft(kind: Exclude<SettingKind, 'boolean'>, draft: string): { value: unknown } | { error: string } {
  if (kind === 'string') return { value: draft };
  if (kind === 'number') {
    const n = Number(draft.trim().replace(',', '.')); // vírgula decimal, como se escreve em português
    return draft.trim() === '' || !Number.isFinite(n) ? { error: 'Informe um número.' } : { value: n };
  }
  try {
    return { value: JSON.parse(draft) as unknown };
  } catch {
    return { error: 'JSON inválido. Confira as aspas, as vírgulas e os colchetes.' };
  }
}

/** Valor para mostrar em texto corrido ("Padrão: ..."). */
export const showValue = (value: unknown): string => (typeof value === 'boolean' ? (value ? 'ligado' : 'desligado') : typeof value === 'string' ? `"${value}"` : JSON.stringify(value));

export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
