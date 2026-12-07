import type { Connection } from 'mariadb';
import { Prisma } from '../generated/mysql/client.js';
import type { Db } from './index.js';

/** Tabela do Prisma → delegate do cliente, filhas antes das mães (a ordem de apagar; a de inserir é a inversa). */
const DELEGATES = {
  title_tags: 'titleTag', tag_names: 'tagName', tag_tmdb_keywords: 'tagTmdbKeyword', collection_items: 'collectionItem',
  collection_names: 'collectionName', collection_refusals: 'collectionRefusal', title_genres: 'titleGenre', genre_names: 'genreName',
  title_categories: 'titleCategory', category_names: 'categoryName',
  audio_tracks: 'audioTrack', subtitle_tracks: 'subtitleTrack', versions: 'version', jobs: 'job', sources: 'source', playables: 'playable',
  episodes: 'episode', seasons: 'season', tags: 'tag', collections: 'collection', genres: 'genre', categories: 'category', titles: 'title',
  activity: 'activity', incoming_files: 'incomingFile',
} as const;

/** Tabelas do Prisma, filhas antes das mães (a ordem de apagar; a de inserir é a inversa). */
export const TABELAS_EM_ORDEM: readonly string[] = Object.keys(DELEGATES);

const q = (nome: string) => '`' + nome.replace(/`/g, '``') + '`';
const LOTE = 500;
const JSON_NULAVEL = new Set(['probe', 'payload', 'before', 'after']);

/**
 * Copia `origem` para `destino` no mesmo servidor MariaDB: estrutura exata (SHOW CREATE TABLE/TRIGGER), dados e
 * _prisma_migrations. Só lê a origem; tudo o que escreve vai para `destino`. Devolve as linhas copiadas por tabela.
 */
export async function clonarMysql(conn: Connection, origem: string, destino: string): Promise<Record<string, number>> {
  // sem caixa: com lower_case_table_names=1 (padrão no Windows) FCINE e fcine são o mesmo banco
  if (origem.toLowerCase() === destino.toLowerCase()) throw new Error('o banco de destino não pode ser o de origem: o clone o esvazia');
  const tabelasDe = async (banco: string) =>
    ((await conn.query(`SHOW FULL TABLES FROM ${q(banco)} WHERE Table_type = 'BASE TABLE'`)) as Record<string, string>[]).map((r) => Object.values(r)[0]!);
  const doOrigem = await tabelasDe(origem);
  const gatilhos = (await conn.query(`SHOW TRIGGERS FROM ${q(origem)}`)) as { Trigger: string }[];

  await conn.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    await conn.query(`USE ${q(destino)}`); // o DDL do SHOW CREATE TABLE não traz banco: cai no destino
    for (const t of await tabelasDe(destino)) await conn.query(`DROP TABLE IF EXISTS ${q(destino)}.${q(t)}`); // os gatilhos caem junto
    for (const t of doOrigem) {
      const [r] = (await conn.query(`SHOW CREATE TABLE ${q(origem)}.${q(t)}`)) as Record<string, string>[];
      await conn.query(r!['Create Table']!);
    }
    const copiadas: Record<string, number> = {};
    for (const t of doOrigem) {
      const colunas = (await conn.query(
        "SELECT column_name AS nome FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND extra NOT LIKE '%GENERATED%' ORDER BY ordinal_position",
        [origem, t],
      )) as { nome: string }[];
      const lista = colunas.map((c) => q(c.nome)).join(', ');
      const res = (await conn.query(`INSERT INTO ${q(destino)}.${q(t)} (${lista}) SELECT ${lista} FROM ${q(origem)}.${q(t)}`)) as { affectedRows: number | bigint };
      copiadas[t] = Number(res.affectedRows);
    }
    // gatilhos depois dos dados: a carga não passa pelas regras deles (a origem já as cumpre)
    for (const g of gatilhos) {
      const [r] = (await conn.query(`SHOW CREATE TRIGGER ${q(origem)}.${q(g.Trigger)}`)) as Record<string, string>[];
      await conn.query(r!['SQL Original Statement']!);
    }
    return copiadas;
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  }
}

const migracoes = async (db: Db) =>
  (await db.$queryRawUnsafe<{ migration_name: string }[]>('SELECT migration_name FROM _prisma_migrations ORDER BY migration_name')).map((m) => m.migration_name);

type Delegate = {
  findMany(a: { skip: number; take: number; orderBy: Record<string, 'asc'>[] }): Promise<Record<string, unknown>[]>;
  createMany(a: { data: Record<string, unknown>[] }): Promise<unknown>;
  deleteMany(): Promise<unknown>;
};

/** Copia as linhas de um banco para outro na mesma versão de migração (esvazia o destino antes); recusa se as listas de _prisma_migrations diferem. */
export async function trazerParaSqlite(origem: Db, destino: Db): Promise<Record<string, number>> {
  // o PRAGMA só existe no SQLite; no MariaDB dá erro, e o destino que não é SQLite nunca é esvaziado
  const arquivo = async (db: Db) => (await db.$queryRawUnsafe<{ file: string }[]>('PRAGMA database_list').catch(() => undefined))?.[0]?.file;
  const [arqOrigem, arqDestino] = [await arquivo(origem), await arquivo(destino)];
  if (arqDestino === undefined) throw new Error('o destino precisa ser um SQLite: a cópia o esvazia');
  if (arqOrigem === arqDestino) throw new Error('origem e destino são o mesmo banco: a cópia apagaria a origem antes de lê-la');
  const [a, b] = [await migracoes(origem), await migracoes(destino)];
  if (a.join() !== b.join())
    throw new Error(
      `As migrações dos dois bancos diferem (origem: ${a.join(', ') || 'nenhuma'}; destino: ${b.join(', ') || 'nenhuma'}): rode npm run db:ensaio e traga do banco de teste`,
    );
  const d = (db: Db, t: string) => (db as unknown as Record<string, Delegate>)[DELEGATES[t as keyof typeof DELEGATES]]!;
  for (const t of TABELAS_EM_ORDEM) await d(destino, t).deleteMany();
  const copiadas: Record<string, number> = {};
  for (const t of [...TABELAS_EM_ORDEM].reverse()) {
    let n = 0;
    for (;;) {
      const linhas = await d(origem, t).findMany({ skip: n, take: LOTE, orderBy: [{ id: 'asc' }] });
      if (!linhas.length) break;
      // Json nulo volta como null, mas o createMany pede DbNull
      const data = linhas.map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v === null && JSON_NULAVEL.has(k) ? Prisma.DbNull : v])));
      await d(destino, t).createMany({ data });
      n += linhas.length;
    }
    copiadas[t] = n;
  }
  return copiadas;
}
