import { GENRE_MAX, type Genre, type LabelNames } from '@friend-cine/shared';
import { genreLabel } from '../catalogo/genre-tree';

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Os dois campos da tela (pt-BR e en) sobre os nomes que o item já tem: idioma vazio sai, os outros idiomas ficam. */
export function namesFrom(existing: LabelNames, ptBR: string, en: string): { names: LabelNames } | { error: string } {
  const typed = { 'pt-BR': ptBR.trim(), en: en.trim() };
  const names: LabelNames = { ...existing };
  for (const [lang, text] of Object.entries(typed)) {
    if (text.length > GENRE_MAX) return { error: `O nome em ${lang} passa de ${GENRE_MAX} caracteres.` };
    if (text) names[lang] = text;
    else delete names[lang];
  }
  if (Object.keys(names).length === 0) return { error: 'Escreva o nome em pt-BR ou em en.' };
  return { names };
}

/** Nomes em outros idiomas além do exibido, para ler o item sem abrir a edição. */
export const otherNames = (names: LabelNames, shown: string) =>
  Object.entries(names)
    .filter(([, text]) => text !== shown)
    .map(([lang, text]) => ({ lang, text }));

/** A árvore achatada: cada filho logo abaixo do pai, irmãos em ordem de nome. Pai fora da lista vira nível principal. */
export function genreRows(all: Genre[]): { genre: Genre; depth: number }[] {
  const byName = (a: Genre, b: Genre) => a.name.localeCompare(b.name, 'pt-BR');
  const ids = new Set(all.map((g) => g.id));
  const out: { genre: Genre; depth: number }[] = [];
  const seen = new Set<number>();
  const walk = (parent: number | null, depth: number) => {
    for (const g of all.filter((x) => (parent === null ? x.parentId === null || !ids.has(x.parentId) : x.parentId === parent)).sort(byName)) {
      if (seen.has(g.id)) continue; // dado ruim com ciclo: a API recusa, a guarda só impede laço infinito
      seen.add(g.id);
      out.push({ genre: g, depth });
      walk(g.id, depth + 1);
    }
  };
  walk(null, 0);
  // ciclo: o que ficou de fora aparece no nível principal, para dar para consertar
  for (const g of all.filter((x) => !seen.has(x.id)).sort(byName)) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    out.push({ genre: g, depth: 0 });
    walk(g.id, 1);
  }
  return out;
}

/** Onde o gênero pode ficar: qualquer um, menos ele mesmo e os que estão dentro dele. Em ordem de rótulo. */
export function parentChoices(all: Genre[], id: number): Genre[] {
  const inside = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of all) {
      if (g.parentId === null || !inside.has(g.parentId) || inside.has(g.id)) continue;
      inside.add(g.id);
      grew = true;
    }
  }
  return all
    .filter((g) => !inside.has(g.id))
    .map((g) => ({ g, label: genreLabel(g, all) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    .map((x) => x.g);
}

/** Filtro da lista de tags: sem acento nem caixa, em qualquer idioma. */
export const matchesName = (names: LabelNames, q: string) => {
  const f = fold(q.trim());
  return !f || Object.values(names).some((n) => fold(n).includes(f));
};

/** Aba para onde a tecla leva (setas com volta, Home, End); null deixa a tecla passar, inclusive Alt+Esquerda e Ctrl+Home do navegador. */
export function tabTarget(key: string, i: number, n: number, mods: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}): number | null {
  if (mods.altKey || mods.ctrlKey || mods.metaKey) return null;
  const to: Record<string, number> = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 };
  return to[key] ?? null;
}

/** A linha que recebe o foco quando a do `id` some: a seguinte, ou a anterior se era a última; null sem outra. */
export function neighbourId(ids: number[], id: number): number | null {
  const i = ids.indexOf(id);
  return i < 0 ? null : (ids[i + 1] ?? ids[i - 1] ?? null);
}

export const countLabel = (n: number) => (n === 0 ? 'Sem títulos' : n === 1 ? '1 título' : `${n} títulos`);
