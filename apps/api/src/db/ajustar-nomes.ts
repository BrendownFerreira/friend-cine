import { fold } from '../catalog/titles.js';
import type { Db } from './index.js';

type Nomes = {
  findMany(a: { select: { id: true; name: true; nameFold: true } }): Promise<{ id: number; name: string; nameFold: string }[]>;
  update(a: { where: { id: number }; data: { nameFold: string } }): Promise<unknown>;
};

/**
 * Recalcula com `fold()` o `name_fold` das quatro tabelas de nomes onde ele difere (o SQL da 0004 só sabe LOWER, que
 * não tira acento). Idempotente; roda depois de cada `migrar`. Devolve quantas linhas acertou.
 */
export async function ajustarNomesDobrados(db: Db): Promise<number> {
  let acertadas = 0;
  for (const tabela of [db.categoryName, db.genreName, db.tagName, db.collectionName] as unknown as Nomes[]) {
    for (const l of await tabela.findMany({ select: { id: true, name: true, nameFold: true } })) {
      const certo = fold(l.name);
      if (certo === l.nameFold) continue;
      try {
        await tabela.update({ where: { id: l.id }, data: { nameFold: certo } });
        acertadas++;
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err;
        // shortcut: dois nomes antigos que só diferem por acento ficam com o dobrado de LOWER; juntar à mão
        console.warn(`Nome "${l.name}" ficou com o dobrado "${l.nameFold}": "${certo}" já é de outro nome do mesmo idioma`);
      }
    }
  }
  return acertadas;
}
