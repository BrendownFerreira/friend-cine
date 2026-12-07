import { TitleKind } from '@friend-cine/shared';

export type Filters = { kind: TitleKind | 'all'; genre: string; tag: string; year: number | null; q: string };
export const DEFAULT_FILTERS: Filters = { kind: 'all', genre: '', tag: '', year: null, q: '' };

/** Filtros viram `?tipo=…&genero=…&ano=…&q=…`; o que é padrão fica de fora. */
export function toQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.kind !== 'all') p.set('tipo', f.kind);
  if (f.genre) p.set('genero', f.genre);
  if (f.tag) p.set('tag', f.tag);
  if (f.year !== null) p.set('ano', String(f.year));
  if (f.q.trim()) p.set('q', f.q.trim());
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Valor inválido na URL cai no padrão daquele filtro. */
export function fromQuery(search: string | URLSearchParams): Filters {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const kind = TitleKind.safeParse(p.get('tipo'));
  const year = Number(p.get('ano'));
  return {
    kind: kind.success ? kind.data : 'all',
    genre: p.get('genero')?.trim() ?? '',
    tag: p.get('tag')?.trim() ?? '',
    year: Number.isInteger(year) && year >= 1888 && year <= 2200 ? year : null,
    q: p.get('q')?.trim() ?? '',
  };
}
