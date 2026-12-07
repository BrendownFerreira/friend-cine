import type { Genre } from '@friend-cine/shared';

/** "Fantasia › Isekai": o caminho do gênero pelos pais; sem pai, só o nome. */
export function genreLabel(g: Genre, all: Genre[]): string {
  const path = [g.name];
  const seen = new Set([g.id]); // a API recusa ciclo; a guarda só impede laço infinito com dado ruim
  for (let p = all.find((x) => x.id === g.parentId); p && !seen.has(p.id); p = all.find((x) => x.id === p!.parentId)) {
    path.unshift(p.name);
    seen.add(p.id);
  }
  return path.join(' › ');
}

/** Gêneros que cabem nas categorias dadas: os sem categoria e os presos a uma delas, em ordem de rótulo. */
export function genreOptions(all: Genre[], categoryIds: number[]): Genre[] {
  return all
    .filter((g) => g.categoryId === null || categoryIds.includes(g.categoryId))
    .map((g) => ({ g, label: genreLabel(g, all) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    .map((x) => x.g);
}
