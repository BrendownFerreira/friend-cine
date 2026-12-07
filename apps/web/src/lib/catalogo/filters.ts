import { TitleKind } from '@friend-cine/shared';

/** `genre` e `tag` são ids (o nome muda com o idioma; o id não). */
export type Filters = { kind: TitleKind | 'all'; genre: number | null; tag: number | null; year: number | null; q: string };
export const DEFAULT_FILTERS: Filters = { kind: 'all', genre: null, tag: null, year: null, q: '' };
const positiveId = (v: string | null) => {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : null;
};

/** Filtros viram `?tipo=…&genero=…&ano=…&q=…`; o que é padrão fica de fora. */
export function toQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.kind !== 'all') p.set('tipo', f.kind);
  if (f.genre !== null) p.set('genero', String(f.genre));
  if (f.tag !== null) p.set('tag', String(f.tag));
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
    genre: positiveId(p.get('genero')),
    tag: positiveId(p.get('tag')),
    year: Number.isInteger(year) && year >= 1888 && year <= 2200 ? year : null,
    q: p.get('q')?.trim() ?? '',
  };
}
