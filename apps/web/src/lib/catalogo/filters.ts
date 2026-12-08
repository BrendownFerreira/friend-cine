import { TitleKind } from '@friend-cine/shared';

/** `category` é o slug ('' = todas); `genre`, `tag` e `person` são ids (o nome muda com o idioma; o id não). */
export type Filters = { kind: TitleKind | 'all'; category: string; genre: number | null; tag: number | null; person: number | null; year: number | null; q: string };
export const DEFAULT_FILTERS: Filters = { kind: 'all', category: '', genre: null, tag: null, person: null, year: null, q: '' };
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const positiveId = (v: string | null) => {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : null;
};

/** Filtros viram `?tipo=…&categoria=…&genero=…&tag=…&pessoa=…&ano=…&q=…`; o que é padrão fica de fora. */
export function toQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.kind !== 'all') p.set('tipo', f.kind);
  if (f.category) p.set('categoria', f.category);
  if (f.genre !== null) p.set('genero', String(f.genre));
  if (f.tag !== null) p.set('tag', String(f.tag));
  if (f.person !== null) p.set('pessoa', String(f.person));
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
  const category = p.get('categoria') ?? '';
  return {
    kind: kind.success ? kind.data : 'all',
    category: SLUG.test(category) ? category : '',
    genre: positiveId(p.get('genero')),
    tag: positiveId(p.get('tag')),
    person: positiveId(p.get('pessoa')),
    year: Number.isInteger(year) && year >= 1888 && year <= 2200 ? year : null,
    q: p.get('q')?.trim() ?? '',
  };
}

/** Catálogo com os títulos em que a pessoa está (elenco, direção ou criação). */
export const personHref = (id: number): string => `/catalogo${toQuery({ ...DEFAULT_FILTERS, person: id })}`;
