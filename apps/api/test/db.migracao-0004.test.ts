import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SEMENTE_CATEGORIAS, SEMENTE_GENEROS } from '@friend-cine/shared';
import Database from 'better-sqlite3';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, type Config } from '../src/config.js';
import { fold } from '../src/catalog/titles.js';
import { ajustarNomesDobrados } from '../src/db/ajustar-nomes.js';
import { createDb } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

// Monta o banco de antes da 0004 executando os migration.sql de 0001 a 0003 (SQLite em arquivo temporário, ou o
// fcine_test com TEST_DB_DRIVER=mysql, esvaziado), grava o estado de hoje e aplica a 0004.
const MYSQL = process.env.TEST_DB_DRIVER === 'mysql';
const ANTES = ['0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas'];
const sql = (m: string) => readFileSync(new URL(`../prisma/${MYSQL ? 'mysql' : 'sqlite'}/migrations/${m}/migration.sql`, import.meta.url), 'utf8');

type Banco = {
  exec(sql: string): Promise<void>;
  all<T = Record<string, unknown>>(sql: string, ...p: unknown[]): Promise<T[]>;
  config: Config;
  fechar(): Promise<void>;
};

let pasta: string | undefined;
let n = 0;

async function esvaziarMysql(conn: Connection): Promise<void> {
  const tabelas = (await conn.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()')) as { t: string }[];
  if (tabelas.length) await conn.query(`SET FOREIGN_KEY_CHECKS = 0; DROP TABLE ${tabelas.map((r) => '`' + r.t + '`').join(', ')}; SET FOREIGN_KEY_CHECKS = 1`);
}

async function abrir(): Promise<Banco> {
  if (MYSQL) {
    const config = configTeste();
    const conn = await mariadb.createConnection({
      host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME,
      multipleStatements: true, bigIntAsNumber: true, logParam: false,
    });
    await esvaziarMysql(conn); // os gatilhos caem com as tabelas
    return {
      exec: async (s) => void (await conn.query(s)),
      all: async <T,>(s: string, ...p: unknown[]) => (await conn.query(s, p)) as T[],
      config,
      fechar: () => conn.end(),
    };
  }
  pasta ??= mkdtempSync(path.join(tmpdir(), 'fcine-0004-'));
  const config = loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: path.join(pasta, `${++n}.db`) });
  const db = new Database(config.DB_FILE);
  return {
    exec: async (s) => void db.exec(s),
    all: async <T,>(s: string, ...p: unknown[]) => db.prepare(s).all(...p) as T[],
    config,
    fechar: async () => void db.close(),
  };
}

const D = "'2026-12-07 00:00:00'";
let banco: Banco;

/** Estado de hoje: um título por gênero da lista, na ordem; o primeiro é anime e tem as tags e a coleção. */
async function gravarHoje(generos: string[][]): Promise<void> {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const linhas = [
    ...generos.map((_, i) => `INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (${i + 1}, ${i ? "'movie'" : "'anime'"}, 'T${i + 1}', 't${i + 1}', ${D}, ${D})`),
    ...generos.flatMap((gs, i) => gs.map((g, p) => `INSERT INTO title_genres (title_id, position, name) VALUES (${i + 1}, ${p}, ${q(g)})`)),
    `INSERT INTO tags (id, name, name_fold, created_at) VALUES (1, 'dystopia', 'dystopia', ${D}), (2, 'Minha tag', 'minha tag', ${D})`,
    'INSERT INTO title_tags (title_id, tag_id) VALUES (1, 1), (1, 2)',
    "INSERT INTO tmdb_keyword_names (tmdb_keyword_id, name) VALUES (4565, 'dystopia'), (9663, 'sequel')",
    `INSERT INTO collections (id, name, name_fold, created_at, updated_at) VALUES (1, 'Jogos Vorazes', 'jogos vorazes', ${D}, ${D})`,
    'INSERT INTO collection_items (collection_id, title_id, position) VALUES (1, 1, 0)',
    `INSERT INTO incoming_files (path, original_name, suggested_kind, suggestion, created_at, updated_at) VALUES ('a.mkv', 'a.mkv', 'anime', '{}', ${D}, ${D})`,
  ];
  for (const l of linhas) await banco.exec(l);
}

const generosDo = (titleId: number) =>
  banco.all<{ slug: string | null; name: string }>(
    `SELECT g.slug, gn.name FROM title_genres tg JOIN genres g ON g.id = tg.genre_id
     LEFT JOIN genre_names gn ON gn.genre_id = g.id AND gn.lang = 'pt-BR' WHERE tg.title_id = ? ORDER BY tg.position`,
    titleId,
  );
const categoriasDo = async (titleId: number) =>
  (await banco.all<{ slug: string }>('SELECT c.slug FROM title_categories tc JOIN categories c ON c.id = tc.category_id WHERE tc.title_id = ? ORDER BY c.slug', titleId)).map((r) => r.slug);
const nomes = (tabela: string, chave: string, id: number) =>
  banco.all<{ lang: string; name: string }>(`SELECT lang, name FROM ${tabela} WHERE ${chave} = ? ORDER BY lang`, id);

describe(`migração 0004 (${MYSQL ? 'MySQL' : 'SQLite'})`, () => {
  beforeEach(async () => {
    banco = await abrir();
    for (const m of ANTES) await banco.exec(sql(m));
    // refazer as migrações a cada teste passa dos 15 s padrão com a suíte inteira disputando o disco
  }, MYSQL ? 120_000 : 60_000);
  afterEach(() => banco.fechar());
  afterAll(async () => {
    if (pasta) rmSync(pasta, { recursive: true, force: true, maxRetries: 5 });
    if (!MYSQL) return;
    // devolve o fcine_test migrado pelo Prisma (com _prisma_migrations) para os outros testes e a próxima execução
    const config = configTeste();
    const conn = await mariadb.createConnection({ host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME, multipleStatements: true, logParam: false });
    try {
      await esvaziarMysql(conn);
    } finally {
      await conn.end();
    }
    await migrar(config);
  });

  it('migração leva os dados de hoje', async () => {
    await gravarHoje([['Ação', 'Action & Adventure', 'Gênero Estranho']]);
    await banco.exec(sql('0004_organizacao_catalogo'));

    expect((await banco.all<{ kind: string }>('SELECT kind FROM titles WHERE id = 1'))[0]!.kind).toBe('series');
    expect((await banco.all<{ k: string }>('SELECT suggested_kind AS k FROM incoming_files'))[0]!.k).toBe('series');
    expect(await categoriasDo(1)).toEqual(['anime']);
    expect(await generosDo(1)).toEqual([
      { slug: 'acao', name: 'Ação' },
      { slug: 'aventura', name: 'Aventura' },
      { slug: null, name: 'Gênero Estranho' },
    ]);
    expect(await nomes('tag_names', 'tag_id', 1)).toEqual([{ lang: 'en', name: 'dystopia' }]);
    expect(await nomes('tag_names', 'tag_id', 2)).toEqual([{ lang: 'pt-BR', name: 'Minha tag' }]);
    expect(await banco.all('SELECT tmdb_keyword_id AS k, tag_id AS t FROM tag_tmdb_keywords WHERE tag_id = 1')).toEqual([{ k: 4565, t: 1 }]);
    // palavra-chave sem tag vira tag (sem título) com o nome en e a ligação
    const [sequel] = await banco.all<{ t: number }>("SELECT tag_id AS t FROM tag_tmdb_keywords WHERE tmdb_keyword_id = 9663");
    expect(await nomes('tag_names', 'tag_id', sequel!.t)).toEqual([{ lang: 'en', name: 'sequel' }]);
    expect(await nomes('collection_names', 'collection_id', 1)).toEqual([{ lang: 'pt-BR', name: 'Jogos Vorazes' }]);
    expect(await banco.all('SELECT kind FROM collections')).toEqual([{ kind: 'franchise' }]);
    expect(await banco.all('SELECT title_id AS t, child_collection_id AS c, role FROM collection_items')).toEqual([{ t: 1, c: null, role: 'main' }]);
    const sobra = MYSQL
      ? "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('tmdb_keyword_names', '_genero_antigo', '_nome_antigo', '_tag_nova', '_title_genres_velho')"
      : "SELECT name AS t FROM sqlite_master WHERE name IN ('tmdb_keyword_names', '_genero_antigo', '_nome_antigo', '_tag_nova') OR name LIKE '%_novo'";
    expect(await banco.all(sobra)).toEqual([]);
  });

  it('palavra-chave fica com a tag de mesmo dobrado, mesmo se a grafia difere', async () => {
    // o tags.ts antigo achava a tag pelo dobrado: "dystopia" aceita caiu na tag digitada "Dystopia"
    for (const l of [
      `INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (1, 'movie', 'T1', 't1', ${D}, ${D})`,
      `INSERT INTO tags (id, name, name_fold, created_at) VALUES (1, 'Dystopia', 'dystopia', ${D})`,
      'INSERT INTO title_tags (title_id, tag_id) VALUES (1, 1)',
      "INSERT INTO tmdb_keyword_names (tmdb_keyword_id, name) VALUES (10, 'dystopia')",
    ])
      await banco.exec(l);
    await banco.exec(sql('0004_organizacao_catalogo'));
    expect(await banco.all('SELECT tmdb_keyword_id AS k, tag_id AS t FROM tag_tmdb_keywords')).toEqual([{ k: 10, t: 1 }]);
    expect(await banco.all('SELECT tag_id AS t, lang, name FROM tag_names')).toEqual([{ t: 1, lang: 'pt-BR', name: 'Dystopia' }]);
  });

  it('nome antigo que só difere da semente na caixa cai no gênero da semente', async () => {
    await gravarHoje([['Ficção Científica']]);
    await banco.exec(sql('0004_organizacao_catalogo'));
    expect(await generosDo(1)).toEqual([{ slug: 'ficcao-cientifica', name: 'Ficção científica' }]);
    // filtro em JS: no MariaDB a colação de genre_names.name não distingue a caixa
    expect((await banco.all<{ name: string }>('SELECT name FROM genre_names')).filter((r) => r.name === 'Ficção Científica')).toEqual([]);
  });

  it('documentário antigo vira categoria', async () => {
    await gravarHoje([['Drama'], ['Documentário', 'Kids', 'TV Movie']]);
    await banco.exec(sql('0004_organizacao_catalogo'));
    expect(await categoriasDo(2)).toEqual(['documentario', 'infantil']);
    expect(await generosDo(2)).toEqual([]);
    expect(await banco.all("SELECT genre_id FROM genre_names WHERE name IN ('Documentário', 'Kids', 'TV Movie')")).toEqual([]);
  });

  it('semente bate com a taxonomia', async () => {
    await banco.exec(sql('0004_organizacao_catalogo'));
    const cats = await banco.all<{ slug: string; pt: string; en: string; ptf: string; enf: string }>(
      `SELECT c.slug, pt.name AS pt, en.name AS en, pt.name_fold AS ptf, en.name_fold AS enf FROM categories c
       JOIN category_names pt ON pt.category_id = c.id AND pt.lang = 'pt-BR' JOIN category_names en ON en.category_id = c.id AND en.lang = 'en' ORDER BY c.position`,
    );
    expect(cats).toEqual(SEMENTE_CATEGORIAS.map((c) => ({ slug: c.slug, pt: c.ptBR, en: c.en, ptf: fold(c.ptBR), enf: fold(c.en) })));
    const gens = await banco.all(
      `SELECT g.slug, pt.name AS ptBR, en.name AS en, g.tmdb_genre_id AS tmdbGenreId, p.slug AS parent, c.slug AS category, pt.name_fold AS ptf, en.name_fold AS enf
       FROM genres g LEFT JOIN genres p ON p.id = g.parent_id LEFT JOIN categories c ON c.id = g.category_id
       JOIN genre_names pt ON pt.genre_id = g.id AND pt.lang = 'pt-BR' JOIN genre_names en ON en.genre_id = g.id AND en.lang = 'en' ORDER BY g.id`,
    );
    expect(gens).toEqual(SEMENTE_GENEROS.map((g) => ({ ...g, ptf: fold(g.ptBR), enf: fold(g.en) })));
  });

  it('ajuste acerta o dobrado', async () => {
    // "Acão" fica com o dobrado de LOWER: dobrado de verdade, "acao", já é o nome pt-BR de Ação
    await gravarHoje([['Gênero Estranho', 'Acão']]);
    await banco.exec(sql('0004_organizacao_catalogo'));
    const db = await createDb(banco.config);
    try {
      expect(await ajustarNomesDobrados(db)).toBe(1);
      expect(await ajustarNomesDobrados(db)).toBe(0);
    } finally {
      await db.$disconnect();
    }
    // filtro em JS: no MariaDB, name = 'Acão' casaria também 'Ação' (colação sem acento)
    const todos = await banco.all<{ name: string; f: string }>('SELECT name, name_fold AS f FROM genre_names');
    const dobrado = (nome: string) => todos.find((r) => r.name === nome)?.f;
    expect(dobrado('Gênero Estranho')).toBe('genero estranho');
    expect(dobrado('Acão')).toBe('acão');
  });

  it('item com título e filha ao mesmo tempo é recusado', async () => {
    await gravarHoje([['Drama']]);
    await banco.exec(sql('0004_organizacao_catalogo'));
    await banco.exec(`INSERT INTO collections (id, created_at, updated_at) VALUES (2, ${D}, ${D})`);
    await expect(banco.exec('INSERT INTO collection_items (collection_id, title_id, child_collection_id, position) VALUES (2, 1, 1, 0)')).rejects.toThrow();
    await expect(banco.exec('INSERT INTO collection_items (collection_id, title_id, child_collection_id, position) VALUES (2, NULL, NULL, 0)')).rejects.toThrow();
    await expect(banco.exec("INSERT INTO collection_items (collection_id, child_collection_id, position, role) VALUES (2, 1, 0, 'outro')")).rejects.toThrow();
    await banco.exec("INSERT INTO collection_items (collection_id, child_collection_id, position, role) VALUES (2, 1, 0, 'prequel')");
    expect(await banco.all('SELECT title_id AS t, role FROM collection_items WHERE collection_id = 2')).toEqual([{ t: null, role: 'prequel' }]);
  });
});
