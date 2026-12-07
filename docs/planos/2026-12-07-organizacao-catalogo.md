# Organização do catálogo: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** separar formato de categoria (Cyberpunk = Série + Anime), dar ao catálogo categorias,
gêneros em árvore, tags e coleções aninhadas com um nome por idioma, e trazer os dados de produção
para o novo modelo sem perder nada.

**Arquitetura:** uma migração `0004` escrita à mão nos dois bancos cria as tabelas, semeia categorias
e gêneros e converte os dados de hoje; um ajuste em código (`ajustarNomesDobrados`) acerta o nome
dobrado que o SQL não sabe tirar acento. O contrato em `packages/shared` muda primeiro (com mocks e
adaptações mínimas da web, que o tipo obriga); a API ganha `labels.ts`, `categories.ts` e `genres.ts`
e estende tags, coleções, TMDB e parecidos; a web muda Entrada, editar, título, catálogo, início,
coleções e ganha `/classificacao`. Antes de tudo, dois scripts dão o ensaio sobre uma cópia da
produção e trazem os dados para o SQLite local.

**Tecnologias:** Fastify 5, Prisma 7, MariaDB e SQLite, Zod, SvelteKit (Svelte 5, runes), Vitest.

**Spec:** `docs/design/2026-12-07-organizacao-catalogo-design.md` (aprovado pelo dono em 2026-12-07: "Aprovado").

**Conferido em:** 16a3466 docs: desenho da organização do catálogo (formato, categorias, gêneros em árvore, nomes por idioma e coleções aninhadas)

## Restrições globais

- Commits sem `Co-Authored-By` e sem citar ferramenta de IA; nada de `CLAUDE.md`, `.claude/`,
  `AGENTS.md`, `.superpowers/`, `.impeccable/` no git. Merge e push só com o ok do dono.
- **O MariaDB de produção (`fcine`) é o que vale e só se lê.** O dono, em 2026-12-07: "o banco em
  produção do mariadb ja tem dados e oque vale e ele, aqui local o sqlite pode ser zerado".
- **O `.env` local aponta para o `fcine` de produção** (`DB_DRIVER=mysql`, `DB_NAME=fcine`), e a API
  roda `migrar()` ao subir (`apps/api/src/index.ts:14`). Nenhuma tarefa sobe a API (`npm run dev`,
  `npm start`) com esse `.env`. Para rodar a API aqui, use `DB_DRIVER=sqlite` no ambiente do processo
  (o `.env` não se edita; ele é do dono). A `0004` chega à produção só pela implantação, com o ok dele.
- **Não rode `npm run db:migracao`** (esvazia o banco sombra). A `0004` se escreve à mão, uma por banco.
- Testes no MySQL usam `fcine_test` (`TEST_DB_DRIVER=mysql`), que os testes esvaziam.
- Textos de tela, logs e comentários em português; código novo segue o vizinho (ESM, `.js` nos imports da API).
- Toda rota que altera: `requireActor(req)`, e o ato entra na atividade (`recordActivity`).
- Telas novas e alteradas (Tarefas 9 a 13) passam pelos skills `impeccable` e `frontend-design`
  (com o `frontend-design-extras`), no sistema de `docs/design/2026-12-05-web-sistema-visual.md`.
  O dono, em 2026-12-07: "nao esqueça de usar as skills impecable e front-design para as telas".
- O TMDB sugere, o dono confirma: nada vira categoria, gênero, tag ou coleção do título sem passar
  pela tela (anti-objetivo 2 da spec).
- Idioma de exibição: `pt-BR`, depois `en`, depois o primeiro nome que existir (`pickName`, Tarefa 4).
- Limites: nome de categoria, gênero e tag até `GENRE_MAX` (100); de coleção até `TITLE_NAME_MAX` (255).

## Onde o plano se afasta da spec

- **Os CHECKs `titles_kind_ck` e `incoming_files_suggested_kind_ck` continuam aceitando `'anime'`.**
  Tirar o valor pede recriar `titles` no SQLite, com todas as chaves que apontam para ela, só para
  barrar um valor que a API (`TitleKind` sem `anime`) já recusa. A `0004` converte as linhas.
- **`collectionPaths` vai só no `getTitle` (`TitleDetailSchema`), não no `TitleSchema`.** O `Title`
  entra no antes e depois da atividade a cada edição; a trilha das coleções não é dado do título.
- **`listTitles` filtra `genre` e `tag` por id, não por nome.** Com nomes por idioma, o nome deixa de
  identificar; os links do título levam o id.

## Foco da revisão

1. A `0004` aplicada sobre uma cópia da produção: os 8 títulos, as 2 coleções e os 5 itens continuam,
   cada título com os mesmos gêneros (desdobrados) e as mesmas tags (teste `migração leva os dados de
   hoje`, Tarefa 2; e o ensaio da Tarefa 14 sobre o `fcine` copiado).
2. Pôr uma coleção dentro dela mesma ou de uma neta: 409 e nada gravado (teste `recusa ciclo`, Tarefa 7).
3. Nome de tag digitado no outro idioma ("dystopia" quando a tag tem pt-BR "distopia" e en "dystopia"):
   cai na mesma tag (teste `nome em outro idioma acha a mesma tag`, Tarefa 5).
4. Tirar a tag do último título: ela fica, com os nomes e as palavras-chave, e some das sugestões
   (teste `tag sem título fica e sai das sugestões`, Tarefa 5).
5. Apagar uma coleção com filhas: as filhas ficam; sem outro pai, aparecem como raiz (teste
   `apagar coleção solta as filhas`, Tarefa 7).

---

### Tarefa 1: Ensaio e cópia para o SQLite local

**Files:**
- Create: `apps/api/scripts/db-ensaio.ts`, `apps/api/scripts/db-trazer.ts`
- Create: `apps/api/src/db/clonar.ts` (`clonarMysql`, `trazerParaSqlite`, `TABELAS_EM_ORDEM`)
- Modify: `apps/api/package.json` e `package.json` da raiz (`db:ensaio`, `db:trazer`, no molde de `db:copiar`)
- Modify: `apps/api/test/db.helpers.ts:41` (`TABELAS` passa a vir de `TABELAS_EM_ORDEM`)
- Test: `apps/api/test/db/clonar.test.ts`

**Interfaces:**
- Produces:

```ts
/** Tabelas do Prisma, filhas antes das mães (a ordem de apagar; a de inserir é a inversa). */
export const TABELAS_EM_ORDEM: readonly string[];
/** Copia `origem` para `destino` no mesmo servidor MariaDB: estrutura exata (SHOW CREATE TABLE/TRIGGER), dados e _prisma_migrations. Só lê a origem. */
export async function clonarMysql(conn: import('mariadb').Connection, origem: string, destino: string): Promise<Record<string, number>>;
/** Copia as linhas de um banco para outro na mesma versão de migração; recusa se as listas de _prisma_migrations diferem. */
export async function trazerParaSqlite(origem: Db, destino: Db): Promise<Record<string, number>>;
```

- `clonarMysql`: no destino, `SET FOREIGN_KEY_CHECKS=0`, apaga todas as tabelas e gatilhos; cria cada
  tabela da origem com o DDL do `SHOW CREATE TABLE` (sem qualificar banco), depois os gatilhos
  (`SHOW TRIGGERS` + `SHOW CREATE TRIGGER`), e copia com `INSERT INTO destino.t (colunas) SELECT
  colunas FROM origem.t`, só as colunas não geradas (`information_schema.columns`, `extra` sem
  `GENERATED`). Recusa se `destino` for igual a `origem` (sem caixa), como `configTeste` faz.
- `db:ensaio` (com o `.env`): lê `DB_NAME` na produção (`DB_*`, sessão READ ONLY) e clona em `DB_TEST_NAME` no servidor de teste
  (`DB_TEST_HOST`/`USER`/`PORT`/`PASSWORD`, um MariaDB local; recusa sem `DB_TEST_HOST` e o servidor da produção, e nada de `DB_*`
  vale nele; `db:trazer` e `db:migracao` seguem a mesma regra), roda `migrar()` com
  `DB_NAME=DB_TEST_NAME` (aplica as migrações novas), `ajustarNomesDobrados` (Tarefa 2; até ela
  existir, pule a linha) e imprime a contagem de cada tabela antes e depois.
- `db:trazer [banco MySQL]` (padrão `DB_TEST_NAME`): migra e esvazia o SQLite de `DB_FILE` e copia
  para ele, modelo a modelo (`findMany` em lotes de 500, `createMany`), na ordem inversa de
  `TABELAS_EM_ORDEM`. Recusa trazer do `DB_NAME` direto quando as migrações diferem, com a mensagem
  "rode npm run db:ensaio e traga do banco de teste".

- [ ] **Passo 1: Testes** em `clonar.test.ts` (molde de `db.helpers.ts`):
  - `trazer copia as linhas e mantém os ids`: dois bancos SQLite de teste (`configTeste(arquivo)`),
    um título e um gênero no primeiro; depois de `trazerParaSqlite`, o segundo tem o título com o mesmo `id`.
  - `trazer recusa versões diferentes`: com uma linha a mais em `_prisma_migrations` do primeiro → rejeita com `/migra/`.
  - `clonar recusa o mesmo banco`: `clonarMysql(conn, 'fcine_test', 'FCINE_TEST')` → rejeita (sem abrir conexão real: passe um objeto que falha se chamado).
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/db/clonar.test.ts` → FAIL (módulo inexistente).
- [ ] **Passo 3:** `clonar.ts`, os dois scripts e as entradas do `package.json`.
- [ ] **Passo 4:** Run o mesmo → PASS. Depois, uma vez, `npm run db:ensaio`: a saída mostra as mesmas
  contagens antes e depois (ainda não há migração nova; hoje 8 títulos, 2 coleções). Depois
  `DB_DRIVER=sqlite npm run db:trazer`: o SQLite local fica com os 8 títulos.
- [ ] **Passo 5: Commit** `feat(api): ensaio sobre cópia da produção e cópia para o SQLite local`

### Tarefa 2: Tabelas, migração 0004 e semente

**Files:**
- Modify: `apps/api/prisma/schema.prisma`; gerado: `apps/api/prisma/sqlite/schema.prisma` (`npm run db:gerar`)
- Create: `apps/api/prisma/mysql/migrations/0004_organizacao_catalogo/migration.sql`
- Create: `apps/api/prisma/sqlite/migrations/0004_organizacao_catalogo/migration.sql`
- Create: `packages/shared/src/rules/taxonomia.ts` (exportado no `index.ts` do shared)
- Create: `apps/api/src/db/ajustar-nomes.ts` (`ajustarNomesDobrados`)
- Modify: `apps/api/src/index.ts:14` e `apps/api/scripts/db-copiar.ts`, `db-ensaio.ts` (chamam o ajuste depois de `migrar`)
- Modify: `apps/api/src/db/clonar.ts` (`TABELAS_EM_ORDEM` com as tabelas novas, sem `tmdb_keyword_names`)
- Test: `apps/api/test/db/migracao-0004.test.ts`

**Interfaces:**
- Produces (shared, `taxonomia.ts`):

```ts
export type SementeCategoria = { slug: string; ptBR: string; en: string };
export type SementeGenero = { slug: string; ptBR: string; en: string; tmdbGenreId: number | null; parent: string | null; category: string | null };
export const SEMENTE_CATEGORIAS: readonly SementeCategoria[];
export const SEMENTE_GENEROS: readonly SementeGenero[];
/** Ids do TMDB que não viram um gênero só: viram vários gêneros, uma categoria ou nada. */
export const TMDB_GENERO_ESPECIAL: Readonly<Record<number, { genres: string[]; categories: string[] }>>;
/** Nomes que o banco de hoje guarda em title_genres e que não viram o gênero de mesmo nome. */
export const NOME_DE_GENERO_ANTIGO: Readonly<Record<string, { genres: string[]; categories: string[] }>>;
```

- Produces (Prisma): `Category`, `CategoryName`, `TitleCategory`, `Genre` (`parent`/`children`,
  `category`), `GenreName`, `TagName`, `TagTmdbKeyword`, `CollectionName`; `TitleGenre.genreId`;
  `Collection.kind`, `CollectionItem.childCollectionId` e `role`; relações `Collection.parentItems`
  (itens em que ela é filha). `TmdbKeywordName` sai.
- Produces (API): `ajustarNomesDobrados(db: Db): Promise<number>` (quantas linhas acertou) em `ajustar-nomes.ts`.

Semente (os valores exatos; `slug`, pt-BR, en, id do TMDB, pai, categoria):

| Categorias | |
|---|---|
| `anime` Anime / Anime | `documentario` Documentário / Documentary |
| `infantil` Infantil / Kids | `reality` Reality / Reality |
| `talk-show` Talk show / Talk show | `novela` Novela / Soap |
| `stand-up` Stand-up / Stand-up comedy | |

Gêneros gerais: `acao` Ação/Action 28; `aventura` Aventura/Adventure 12; `animacao` Animação/Animation 16;
`comedia` Comédia/Comedy 35; `crime` Crime/Crime 80; `drama` Drama/Drama 18; `familia` Família/Family 10751;
`fantasia` Fantasia/Fantasy 14; `historia` História/History 36; `terror` Terror/Horror 27;
`musica` Música/Music 10402; `misterio` Mistério/Mystery 9648; `romance` Romance/Romance 10749;
`ficcao-cientifica` Ficção científica/Science Fiction 878; `thriller` Thriller/Thriller 53;
`guerra` Guerra/War 10752; `faroeste` Faroeste/Western 37; `politica` Política/Politics (sem TMDB).
De Anime (categoria `anime`): `isekai` Isekai (pai `fantasia`), `mecha` Mecha (pai `ficcao-cientifica`),
`shounen` Shounen, `shoujo` Shoujo, `seinen` Seinen, `slice-of-life` Slice of life,
`mahou-shoujo` Mahou shoujo (pai `fantasia`); o nome en é o mesmo do pt-BR.
De Documentário (categoria `documentario`): `natureza` Natureza/Nature, `true-crime` True crime/True crime
(pai `crime`), `biografia` Biografia/Biography, `esporte` Esporte/Sports.

`TMDB_GENERO_ESPECIAL`: 10759 → gêneros `acao`, `aventura`; 10765 → `ficcao-cientifica`, `fantasia`;
10768 → `guerra`, `politica`; 10762 → categoria `infantil`; 10764 → `reality`; 10767 → `talk-show`;
10766 → `novela`; 99 → `documentario`; 10763 e 10770 → nada.
`NOME_DE_GENERO_ANTIGO`: "Action & Adventure", "Sci-Fi & Fantasy", "War & Politics", "Kids", "Reality",
"Talk", "Soap", "News", "Documentário", "Documentary", "Cinema TV", "TV Movie", com o mesmo destino
do id correspondente acima.

Colunas novas e alteradas: as da spec, seção "Dados". Detalhes que a spec não fixa:
- No MariaDB, `name_fold` das quatro tabelas de nomes usa `utf8mb4_nopad_bin`, como `titles.name_fold`;
  `lang` é `VARCHAR(16)`, `name` `VARCHAR(255)`.
- `genres.parent_id` com `ON DELETE SET NULL`; `genres.category_id` com `ON DELETE SET NULL`.
- `collection_items`: CHECK `collection_items_one_ck` = `(title_id IS NULL) <> (child_collection_id IS NULL)`;
  CHECK do `role` com a lista de `CollectionRole`; CHECK do `collections.kind` com a de `CollectionKind`
  (MariaDB com `COLLATE utf8mb4_bin`, como os CHECKs da `0001`).
- `activity_entity_ck` ganha `'category','genre','tag'` (MariaDB: `DROP CONSTRAINT` + `ADD`, como na `0002`).
- No SQLite, recriam-se (`PRAGMA foreign_keys=OFF`, tabela `_novo`, `INSERT … SELECT`, `DROP`,
  `RENAME`, índices) `title_genres`, `collection_items` e `activity`; `tags` e `collections` perdem
  as colunas com `DROP INDEX` + `ALTER TABLE … DROP COLUMN`.

Ordem dos dados dentro da `0004` (os dois bancos): (1) tabelas novas; (2) semente, com o `name_fold`
já escrito no SQL; (3) `title_categories` para `titles.kind = 'anime'` e para os nomes de
`NOME_DE_GENERO_ANTIGO` que viram categoria, depois `UPDATE titles SET kind = 'series' WHERE kind =
'anime'` e o mesmo em `incoming_files.suggested_kind`; (4) tabela temporária `_genero_antigo(name,
genre_id)`: nome igual (binário) a um nome pt-BR ou en da semente → aquele gênero; nome de
`NOME_DE_GENERO_ANTIGO` → seus gêneros (uma linha por gênero); o resto vira um gênero novo sem slug,
com nome pt-BR e `name_fold = LOWER(name)`; (5) `title_genres` refeita por `genre_id`, na ordem de
`position` antiga, sem repetir o par; (6) tags: `en` quando o `name` é o texto de alguma linha de
`tmdb_keyword_names`, senão `pt-BR`; cada linha casada vira `tag_tmdb_keywords`; linha de
`tmdb_keyword_names` sem tag vira tag nova (sem título) com nome `en` e a ligação; (7) coleções: o
`name` vira nome `pt-BR`; `kind` fica `franchise`; (8) `DROP TABLE tmdb_keyword_names` e as colunas velhas.
`ajustarNomesDobrados` recalcula com `fold()` o `name_fold` das quatro tabelas de nomes onde difere;
num choque com o único (`lang`, `name_fold`), deixa a linha como está e loga o nome
(`shortcut: dois nomes antigos que só diferem por acento ficam com o dobrado de LOWER; juntar à mão`).

- [ ] **Passo 1: Testes** em `migracao-0004.test.ts`. No SQLite, monte o banco com
  `better-sqlite3` executando os `migration.sql` de `0001` a `0003` em ordem (lidos do disco);
  com `TEST_DB_DRIVER=mysql`, o mesmo no `fcine_test` por uma conexão `mariadb` com
  `multipleStatements: true`, depois de apagar as tabelas. Grave o estado de hoje e aplique a `0004`:
  - `migração leva os dados de hoje`: um título `anime` com gêneros `['Ação', 'Action & Adventure',
    'Gênero Estranho']`, tags `dystopia` (com linha em `tmdb_keyword_names`, id 4565) e `Minha tag`
    (sem linha), e a coleção `Jogos Vorazes` com o título. Depois: o título tem `kind = 'series'` e a
    categoria `anime`; gêneros, na ordem, `acao`, `aventura` e um gênero sem slug de nome pt-BR
    "Gênero Estranho" (`acao` não se repete); a tag `dystopia` tem só nome `en` e a ligação 4565; a
    tag `Minha tag` tem só nome `pt-BR`; a coleção tem nome pt-BR "Jogos Vorazes", `kind =
    'franchise'` e o item com `role = 'main'`; `tmdb_keyword_names` não existe.
  - `documentário antigo vira categoria`: o gênero "Documentário" vira a categoria `documentario` e não fica gênero.
  - `semente bate com a taxonomia`: cada `SEMENTE_GENEROS` e `SEMENTE_CATEGORIAS` existe com os dois nomes, o `tmdb_genre_id`, o pai e a categoria.
  - `ajuste acerta o dobrado`: depois de `ajustarNomesDobrados`, o `name_fold` de "Gênero Estranho" é `genero estranho`; a segunda chamada devolve 0.
  - `item com título e filha ao mesmo tempo é recusado`: inserir em `collection_items` com os dois preenchidos → erro.
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/db/migracao-0004.test.ts` → FAIL (a pasta `0004` não existe).
- [ ] **Passo 3:** `taxonomia.ts`, `schema.prisma`, `npm run db:gerar`, as duas `migration.sql`,
  `ajustar-nomes.ts` e as chamadas. O código da API ainda lê as colunas velhas: só esta tarefa e a 3
  deixam o `npm run check` vermelho; não faça commit antes de os dois testes passarem.
- [ ] **Passo 4:** Run o mesmo, e `TEST_DB_DRIVER=mysql npx vitest run apps/api/test/db/migracao-0004.test.ts` → PASS nos dois.
- [ ] **Passo 5: Commit** `feat(api): migração 0004 com categorias, gêneros em árvore, nomes por idioma e coleções aninhadas`
  (o `tsc` da API fica vermelho até a Tarefa 3; diga isso na mensagem do commit).

### Tarefa 3: Contrato, mapeadores e mocks

**Files:**
- Modify: `packages/shared/src/domain/enums.ts` (`TitleKind`, `CollectionKind`, `CollectionRole`, `ActivityEntity`)
- Modify: `packages/shared/src/domain/entities.ts`, `packages/shared/src/api/routes.ts`
- Modify: `apps/api/src/catalog/mappers.ts` (`TITLE_INCLUDE`, `TitleRow`, `toTitle`, `toCollection`, novos `toCategory`, `toGenre`, `toTag`)
- Modify: os leitores das colunas velhas na API até compilar: `titles.ts`, `tags.ts`, `collections.ts`, `tmdb/routes.ts`, `incoming.ts`, `db/copiar.ts`
- Modify: `apps/web/src/mocks/fixtures.ts`, `apps/web/src/mocks/handlers.ts`, `apps/web/src/lib/atividade/activity-view.ts`
- Modify (só para compilar, com a tela de hoje): `FilterBar.svelte`, `MetadataForm.svelte`, `IncomingRow.svelte`, `incoming-view.ts`, `routes/+page.svelte`, `catalogo/+page.svelte`, `titulo/[id]/+page.svelte`, `titulo/[id]/editar/+page.svelte`, `colecao/[id]/+page.svelte`, `colecoes/+page.svelte`
- Test: `apps/web/src/mocks/handlers.test.ts`, `apps/web/src/lib/atividade/activity-view.test.ts`, `packages/shared/test/entities.test.ts`

**Interfaces:**
- Produces (shared):

```ts
export const TitleKind = z.enum(['movie', 'series', 'other']);
export const CollectionKind = z.enum(['universe', 'franchise', 'saga', 'theme', 'studio']);
export const CollectionRole = z.enum(['main', 'prequel', 'sequel', 'spinoff', 'special', 'crossover', 'related']);
// ActivityEntity ganha 'category', 'genre', 'tag'

export const LabelNamesSchema = z.record(z.string(), z.string());            // { 'pt-BR': 'Ação', en: 'Action' }
export const LabelNamesInput = z.record(LanguageCodeSchema, z.string().trim().min(1).max(TITLE_NAME_MAX))
  .refine((n) => Object.keys(n).length > 0, 'Informe ao menos um nome');
export const CategoryRefSchema = z.object({ id, slug: z.string(), name: z.string() });
export const GenreRefSchema = z.object({ id, name: z.string(), parentId: id.nullable() });
export const TagRefSchema = z.object({ id, name: z.string() });
export const TitleCollectionRefSchema = z.object({ id, name: z.string(), kind: CollectionKind, role: CollectionRole, position: z.number().int() });
// TitleSchema: categories: CategoryRef[], genres: GenreRef[], tags: TagRef[], collections: TitleCollectionRef[]
// TitleDetailSchema ganha: collectionPaths: z.array(z.array(z.object({ id, name: z.string() })))   // raiz → coleção direta
export const CategorySchema = z.object({ id, slug: z.string(), name: z.string(), names: LabelNamesSchema, position: z.number().int(), count: z.number().int().nonnegative() });
export const GenreSchema = z.object({ id, slug: z.string().nullable(), name: z.string(), names: LabelNamesSchema, parentId: id.nullable(), categoryId: id.nullable(), tmdbGenreId: z.number().int().nullable(), count: z.number().int().nonnegative() });
export const TagSchema = z.object({ id, name: z.string(), names: LabelNamesSchema, tmdbKeywordIds: z.array(z.number().int()), count: z.number().int().nonnegative() });
// CollectionSchema ganha kind: CollectionKind e names: LabelNamesSchema
export const CollectionItemSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('title'), role: CollectionRole, position: z.number().int(), title: TitleListItemSchema }),
  z.object({ type: z.literal('collection'), role: CollectionRole, position: z.number().int(), collection: CollectionSchema }),
]);
// CollectionDetailSchema = CollectionSchema.extend({ parents: z.array(z.object({ id, name: z.string() })), items: z.array(CollectionItemSchema) })   // sai `titles`
// NameCountSchema sai
```

```ts
// TitleInput (routes.ts):
categories: z.array(id).optional(),
genres: z.array(z.union([id, z.object({ name: z.string().trim().min(1).max(GENRE_MAX) })])).optional(),
tags: z.array(z.union([
  z.object({ id }),
  z.object({ tmdbKeywordId: z.number().int().positive(), name: z.string().trim().min(1).max(GENRE_MAX) }),
  z.object({ name: z.string().trim().min(1).max(GENRE_MAX) }),
])).optional(),
collections: z.array(z.union([
  z.object({ id, role: CollectionRole.optional() }),
  z.object({ tmdbId: z.number().int().positive(), name: z.string().trim().min(1).max(TITLE_NAME_MAX), posterPath: z.string().nullable(), backdropPath: z.string().nullable() }),
  z.object({ name: z.string().trim().min(1).max(TITLE_NAME_MAX), kind: CollectionKind.optional() }),
])).optional(),
// listTitles.query: kind?, category?: z.string() (slug), genre?: z.coerce.number().int().positive(), tag?: z.coerce.number().int().positive(), collection? (como hoje), q?, year?, sort
// tmdbDetails.response: genres: z.array(z.object({ tmdbId: z.number().int(), name: z.string() })), originalLanguage: z.string().nullable(),
//   suggested: z.object({ categoryIds: z.array(id), genreIds: z.array(id) }),
//   keywords: z.array(z.object({ tmdbId: z.number().int(), name: z.string(), tagId: id.nullable(), tagName: z.string().nullable() }))
```

| Rota | Método e caminho | Entrada | Resposta |
|---|---|---|---|
| `listCategories` | GET `/api/v1/categories` | — | `{ items: Category[] }` (por `position`) |
| `createCategory` | POST `/api/v1/categories` | `{ names: LabelNamesInput }` | `Category` |
| `updateCategory` | PATCH `/api/v1/categories/:id` | `{ names?, position? }` | `Category` |
| `deleteCategory` | DELETE `/api/v1/categories/:id` | — | `ok` |
| `listGenres` | GET `/api/v1/genres` | `q?` | `{ items: Genre[] }` (todos, achatados) |
| `createGenre` | POST `/api/v1/genres` | `{ names, parentId?, categoryId? }` | `Genre` |
| `updateGenre` | PATCH `/api/v1/genres/:id` | `{ names?, parentId?: id \| null, categoryId?: id \| null }` | `Genre` |
| `deleteGenre` | DELETE `/api/v1/genres/:id` | — | `ok` |
| `listTags` | GET `/api/v1/tags` | `q?` | `{ items: Tag[] }` |
| `updateTag` | PATCH `/api/v1/tags/:id` | `{ names }` | `Tag` |
| `deleteTag` | DELETE `/api/v1/tags/:id` | — | `ok` |
| `listCollections` | como hoje | + `kind?`, `root?: z.literal('1')` | como hoje |
| `createCollection` | como hoje | `{ names, kind?, tmdbCollectionId?, posterPath?, backdropPath?, imageFromTitleId? }` | `Collection` |
| `updateCollection` | como hoje | `{ names?, kind?, items?: ({ titleId: id } \| { collectionId: id }) & { role?: CollectionRole }[], posterFromTitleId?, backdropFromTitleId? }` | `Collection` |

- Mapeadores: `toTitle(r, fallbackPoster, lang = 'pt-BR')` resolve cada nome com `pickName` (Tarefa 4
  o cria; nesta tarefa ele nasce em `apps/api/src/catalog/labels.ts` só com essa função).
- Adaptações da web para compilar, sem mudar o que a tela faz: onde lia `t.genres`/`t.tags` como
  texto, lê `.name`; o filtro de gênero e tag do catálogo passa o id; tipo `anime` some das listas de
  botões (o tipo de hoje vira Formato só na Tarefa 9). Os mocks implementam toda rota nova sobre as
  fixtures; "Kaze no Tabi" vira `series` com a categoria `anime`.

- [ ] **Passo 1: Testes.** `handlers.test.ts`: `ok('listCategories')`, `ok('listGenres')`, `ok('listTags')`
  e `updateTitle` com `categories: [<id de anime>]` devolve `categories[0].slug` `'anime'`.
  `entities.test.ts`: `TitleKind.safeParse('anime').success` é `false`; `CollectionItemSchema` aceita
  `{ type: 'collection', role: 'spinoff', position: 0, collection: … }`.
  `activity-view.test.ts`: entidades `category`, `genre`, `tag` com o texto no formato dos vizinhos.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/mocks/handlers.test.ts src/lib/atividade/activity-view.test.ts` → FAIL.
- [ ] **Passo 3:** contrato, mapeadores, leitores da API, mocks e adaptações.
- [ ] **Passo 4:** Run: `npm run check` → verde (tsc, svelte-check, eslint, vitest no SQLite).
- [ ] **Passo 5: Commit** `feat(shared): contrato de formato, categorias, gêneros, tags e coleções aninhadas`

### Tarefa 4: Nomes, categorias e gêneros na API

**Files:**
- Modify: `apps/api/src/catalog/labels.ts`
- Create: `apps/api/src/catalog/categories.ts`, `apps/api/src/catalog/genres.ts`
- Modify: `apps/api/src/catalog/titles.ts` (`insertTitle`, `updateTitle`, `listTitles`), `apps/api/src/catalog/plugin.ts`
- Modify: `apps/api/src/catalog/incoming.ts` (episódico = só `series`; `insertTitle` já leva `categories` e `genres`)
- Modify: `apps/api/src/db/copiar.ts:52-71` (gêneros por `genreIdsForNames`)
- Modify: `apps/api/test/catalog/helpers.ts:55,69` (`seedMovie.genres` como slugs; `SeedEpisodeOpts.kind` só `'series'`)
- Test: `apps/api/test/catalog/categorias-generos.test.ts`

**Interfaces:**
- Produces:

```ts
// labels.ts
export type LabelKind = 'category' | 'genre' | 'tag' | 'collection';
export function pickName(names: { lang: string; name: string }[], lang?: string): string;   // lang → pt-BR → en → primeiro; '' se vazio
export function namesRecord(names: { lang: string; name: string }[]): Record<string, string>;
/** Troca todos os nomes; choque de (lang, name_fold) com outra linha do mesmo eixo → AppError 409 "Já existe <eixo> com esse nome". */
export async function setNames(tx: Tx, kind: LabelKind, id: number, names: Record<string, string>): Promise<void>;
/** Id pelo nome dobrado, em qualquer idioma (o idioma pedido primeiro). */
export async function findByName(tx: Tx, kind: LabelKind, name: string, lang?: string): Promise<number | null>;
// genres.ts
export async function resolveGenres(db: Tx, refs: (number | { name: string })[]): Promise<number[]>;   // nome novo cria com pt-BR; id inexistente → 404
export async function genreIdsForNames(tx: Tx, names: string[]): Promise<{ genreIds: number[]; categoryIds: number[] }>;
export async function setTitleGenres(tx: Tx, titleId: number, ids: number[]): Promise<void>;
export async function genreWithDescendants(tx: Tx, id: number): Promise<number[]>;
export function genreRoutes(app: FastifyInstance): void;
// categories.ts
export async function setTitleCategories(tx: Tx, titleId: number, ids: number[]): Promise<void>;   // id inexistente → 404
export function categoryRoutes(app: FastifyInstance): void;
```

Regras: `resolveGenres` roda fora da transação do título (mesmo motivo de `ensureTags`); a ordem da
lista é a `position`; ids repetidos contam uma vez. `updateGenre` com `parentId` que é o próprio
gênero ou um descendente → 409 "Um gênero não pode ficar dentro dele mesmo". `deleteGenre` solta os
filhos para a raiz (o banco faz) e tira o gênero dos títulos. `deleteCategory` tira dos títulos e
solta os gêneros presos. `listTitles`: `category` por slug; `genre` traz o gênero e os descendentes.
`genreIdsForNames` usa a semente, `NOME_DE_GENERO_ANTIGO` e cria o que não casar (para o `copiar`).

- [ ] **Passo 1: Testes** em `categorias-generos.test.ts` (molde: `apps/api/test/catalog/tags.test.ts`):
  - `pickName segue o idioma`: `pickName([{lang:'en',name:'Action'},{lang:'pt-BR',name:'Ação'}])` → `'Ação'`; só `en` → `'Action'`; `pickName([{lang:'ja',name:'アクション'}])` → `'アクション'`.
  - `título guarda categorias e gêneros na ordem`: PATCH com `categories: [anime]`, `genres: [isekai, acao]` → `categories[0].slug` `'anime'`, `genres.map(g=>g.name)` `['Isekai','Ação']`, `genres[0].parentId` = id de `fantasia`.
  - `gênero novo pelo nome`: `genres: [{ name: 'Cyberpunk' }]` cria um gênero de nome pt-BR `'Cyberpunk'`; de novo com `'cyberpunk'` não cria outro.
  - `filtro pelo pai traz os filhos`: título em `isekai`; `GET /titles?genre=<fantasia>` o traz.
  - `filtro por categoria`: `GET /titles?category=anime` traz só os títulos com a categoria.
  - `gênero dentro dele mesmo é recusado`: `PATCH /genres/<fantasia>` com `parentId` = isekai → 409.
  - `nome repetido no mesmo idioma é recusado`: `createCategory { names: { 'pt-BR': 'anime' } }` → 409.
  - `apagar categoria solta os gêneros`: depois de `DELETE /categories/<anime>`, `isekai.categoryId` é `null` e o título não tem mais a categoria.
  - `classificar anime como série`: `classifyIncoming` com `newTitle { kind: 'series', categories: [anime], genres: [acao], tmdbId, tmdbKind: 'tv' }` cria o título com temporada (é episódico) e a categoria.
  - `formato anime não existe mais`: `PATCH /titles/:id { kind: 'anime' }` → 400.
  - `sem apelido não cria`: `POST /categories` sem `actorHeaders` → 400 "Informe seu apelido".
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/catalog/categorias-generos.test.ts` → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** Run o mesmo, e com `TEST_DB_DRIVER=mysql` → PASS nos dois; `npx vitest run apps/api` inteiro verde.
- [ ] **Passo 5: Commit** `feat(api): categorias, gêneros em árvore e nomes por idioma`

### Tarefa 5: Tags com nomes por idioma e palavras-chave

**Files:**
- Modify: `apps/api/src/catalog/tags.ts` (`TagInput`, `ensureTags`, `setTitleTags`, rotas; `dropOrphanTags` sai)
- Modify: `apps/api/src/catalog/titles.ts`, `apps/api/src/catalog/delete.ts` (sem `dropOrphanTags`)
- Test: `apps/api/test/catalog/tags.test.ts` (os casos de hoje que tratam de tag órfã mudam)

**Interfaces:**
- Produces:

```ts
export type TagInput = { id: number } | { tmdbKeywordId: number; name: string } | { name: string };
/** Fora da transação: acha ou cria cada tag e devolve os ids, na ordem, sem repetir. */
export async function ensureTags(db: Tx, tags: TagInput[]): Promise<number[]>;
export async function setTitleTags(tx: Tx, titleId: number, ids: number[]): Promise<void>;
```

Regras: `{ id }` inexistente → 404. `{ tmdbKeywordId, name }`: a tag ligada à palavra-chave, se
houver; senão a achada por `findByName`, que ganha a ligação; senão nova, com nome `en` = `name` e a
ligação. `{ name }`: `findByName`; senão nova com nome `pt-BR`. A tag sem título fica. `listTags`
devolve todas com a contagem; `q` filtra pelos nomes em qualquer idioma. O campo de etiquetas da web
esconde contagem zero (Tarefa 10); a API não filtra.

- [ ] **Passo 1: Testes** em `tags.test.ts`:
  - `nome em outro idioma acha a mesma tag`: tag com pt-BR `distopia` e en `dystopia`; PATCH de outro título com `tags: [{ name: 'Dystopia' }]` → `db.tag.count()` 1.
  - `palavra-chave cai na tag ligada`: tag ligada a 4565 com pt-BR `distopia`; `tags: [{ tmdbKeywordId: 4565, name: 'dystopia' }]` → mesma tag, e o título mostra `distopia`.
  - `duas palavras-chave na mesma tag`: com a tag ligada a 4565, aceitar `{ tmdbKeywordId: 377678, name: 'distopia' }` liga 377678 à mesma tag.
  - `tag sem título fica e sai das sugestões`: tira a tag do único título → `db.tag.count()` 1 e `GET /tags` a traz com `count` 0.
  - `renomear tag`: `PATCH /tags/:id { names: { 'pt-BR': 'Distopia', en: 'dystopia' } }` → o título passa a mostrar `Distopia`.
  - `apagar tag solta dos títulos`: `DELETE /tags/:id` → o título fica sem a tag.
  - mantenha `tag nova concorrente não duplica` e `revincular TMDB não mexe nas tags`, ajustados à forma nova.
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/catalog/tags.test.ts` → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** PASS no SQLite e com `TEST_DB_DRIVER=mysql`.
- [ ] **Passo 5: Commit** `feat(api): tags com nomes por idioma, várias palavras-chave e sem apagar sozinhas`

### Tarefa 6: TMDB com ids, idioma original e sugestão

**Files:**
- Modify: `apps/api/src/tmdb/client.ts:130` (`genres` com id; `originalLanguage`)
- Modify: `apps/api/src/tmdb/routes.ts` (`suggested`; `keywords[].tagId/tagName` por `tag_tmdb_keywords`)
- Create: `packages/shared/src/rules/tmdb-sugestao.ts` (`suggestFromTmdb`)
- Test: `packages/shared/test/tmdb-sugestao.test.ts`, `apps/api/test/tmdb/routes.test.ts` (ou o vizinho que já testa `tmdbDetails`)

**Interfaces:**
- Produces:

```ts
/** Slugs sugeridos a partir dos gêneros do TMDB e do idioma original. */
export function suggestFromTmdb(genreIds: number[], originalLanguage: string | null): { genreSlugs: string[]; categorySlugs: string[] };
```

A rota troca slugs por ids (gêneros por `tmdb_genre_id` ou slug; categorias por slug) e, para um id
do TMDB sem gênero no catálogo, não sugere nada (não cria).

- [ ] **Passo 1: Testes.** `tmdb-sugestao.test.ts`:
  - `animação japonesa sugere anime`: `suggestFromTmdb([16, 10759], 'ja')` → `genreSlugs` `['animacao','acao','aventura']`, `categorySlugs` `['anime']`.
  - `animação de outro idioma não sugere anime`: `suggestFromTmdb([16], 'en').categorySlugs` → `[]`.
  - `reality vira categoria`: `suggestFromTmdb([10764], 'pt')` → `{ genreSlugs: [], categorySlugs: ['reality'] }`.
  - `id sem destino some`: `suggestFromTmdb([10770], null)` → os dois vazios.
  No teste da rota: com o cliente dublê devolvendo `genres [{ tmdbId: 16 }]` e `originalLanguage 'ja'`,
  `suggested.categoryIds` traz o id de `anime`; palavra-chave ligada a uma tag traz `tagId` e o nome pt-BR.
- [ ] **Passo 2:** Run: `npx vitest run packages/shared/test/tmdb-sugestao.test.ts` → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** PASS; `npm run check` verde.
- [ ] **Passo 5: Commit** `feat(api): TMDB sugere categorias e gêneros do catálogo`

### Tarefa 7: Coleções aninhadas na API

**Files:**
- Modify: `apps/api/src/catalog/collections.ts`
- Modify: `apps/api/src/catalog/titles.ts` (`updateTitle` com `{ id, role }` e `{ name, kind }`; `getTitle` com `collectionPaths`; `listTitles` com descendentes)
- Test: `apps/api/test/catalog/colecoes-aninhadas.test.ts` (e os testes de coleção de hoje, ajustados a `names` e `items`)

**Interfaces:**
- Produces:

```ts
/** Verdadeiro se pôr `childId` dentro de `parentId` fecha um ciclo (inclui parentId === childId). */
export async function wouldCycle(tx: Tx, parentId: number, childId: number): Promise<boolean>;
/** Ids dos títulos da coleção e de todas as descendentes, sem repetir. */
export async function titleIdsDeep(tx: Tx, collectionId: number): Promise<number[]>;
/** Caminhos raiz → coleção direta, um por coleção direta e por pai (vários pais dão vários caminhos). */
export async function collectionPaths(tx: Tx, titleId: number): Promise<{ id: number; name: string }[][]>;
/** Cria a coleção manual com a imagem do título; nome pt-BR já existente → devolve a existente. Fora da transação. */
export async function findOrCreateManualCollection(db: Tx, name: string, kind: CollectionKind, imageFromTitleId: number): Promise<number>;
```

Regras: `updateCollection.items` substitui a lista (posição = índice); um item com `collectionId`
que fecha ciclo → 409 "Uma coleção não pode ficar dentro dela mesma", nada gravado. `posterFromTitleId`
e `backdropFromTitleId` exigem título na coleção ou nas descendentes (senão 400) e copiam o caminho
dele. Sair do título de uma coleção do TMDB continua gravando a recusa. Os percursos têm guarda de
visitados (o banco pode ter ciclo gravado à mão).

- [ ] **Passo 1: Testes** em `colecoes-aninhadas.test.ts`:
  - `coleção dentro de duas`: Homem-Aranha em Marvel e em Sony → `getCollection(homem).parents` com os dois nomes.
  - `recusa ciclo`: A ⊃ B ⊃ C; `updateCollection(C, items: [{ collectionId: A }])` → 409, e `C` continua sem itens; `updateCollection(A, items: [{ collectionId: A }])` → 409.
  - `itens com papel e ordem`: `items: [{ titleId: 2, role: 'prequel' }, { titleId: 1 }]` → `getCollection.items` `[{ type: 'title', role: 'prequel', position: 0 }, { type: 'title', role: 'main', position: 1 }]`.
  - `filtro por coleção traz as descendentes`: título só em Homem-Aranha aparece em `GET /titles?collection=<marvel>`, uma vez.
  - `criar coleção no editar herda a imagem`: PATCH do título com `collections: [{ name: 'Cyberpunk', kind: 'franchise' }]` → a coleção nova tem `posterUrl` igual ao do título; repetir em outro título usa a mesma coleção.
  - `trilha do título`: título em Homem-Aranha (dentro de Marvel) → `getTitle.collectionPaths` `[[{ name: 'Marvel' }, { name: 'Homem-Aranha' }]]`.
  - `apagar coleção solta as filhas`: apagar Marvel → Homem-Aranha aparece em `listCollections?root=1`.
  - `trocar imagem pela de um título`: `posterFromTitleId` de um título fora da coleção → 400; de dentro → `posterUrl` do título.
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/catalog/colecoes-aninhadas.test.ts` → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** PASS no SQLite e com `TEST_DB_DRIVER=mysql`; `npx vitest run apps/api` verde.
- [ ] **Passo 5: Commit** `feat(api): coleções aninhadas com tipo, papel e ordem`

### Tarefa 8: Parecidos

**Files:**
- Modify: `apps/api/src/catalog/titles.ts` (rota `getSimilar`)
- Test: `apps/api/test/catalog/parecidos.test.ts` (ou o arquivo onde `getSimilar` já é testado)

Regras (spec, "API"): pontos por id, categoria 1, gênero 1, tag 2; ficam de fora os títulos das
coleções `franchise` e `saga` do título e os das `franchise`/`saga` irmãs sob o mesmo pai; empate e o
caso sem pontos como hoje.

- [ ] **Passo 1: Testes:**
  - `temática não exclui`: dois filmes em "Filmes de Natal" (`theme`) com um gênero em comum → um aparece nos parecidos do outro.
  - `franquia exclui`: dois filmes na mesma `franchise` com tags em comum → não aparecem.
  - `irmã sob o mesmo pai exclui`: franquias A e B dentro do universo U; título de B não aparece nos parecidos do título de A.
  - `categoria conta ponto`: com tudo igual, o título que também é `anime` vem antes.
- [ ] **Passo 2:** Run → FAIL. **Passo 3:** implemente. **Passo 4:** PASS nos dois bancos.
- [ ] **Passo 5: Commit** `feat(api): parecidos por categorias, gêneros e tags, só franquia e saga excluem`

### Tarefa 9: Entrada com Formato, categorias e gêneros

**Files:**
- Modify: `apps/web/src/lib/entrada/incoming-view.ts` (`Row` ganha `categories: number[]`, `genres: number[]`; `toClassify`; `hasEpisode` = só `series`)
- Modify: `apps/web/src/lib/entrada/IncomingRow.svelte` (Formato com três botões; etiquetas de Categorias e Gêneros)
- Create: `apps/web/src/lib/catalogo/genre-tree.ts`
- Modify: `apps/web/src/mocks/handlers.ts` (`tmdbDetails` com `suggested`)
- Test: `apps/web/src/lib/entrada/incoming-view.test.ts`, `apps/web/src/lib/catalogo/genre-tree.test.ts`

**Interfaces:**
- Produces (`genre-tree.ts`, usado também nas Tarefas 10, 11 e 13):

```ts
export function genreLabel(g: Genre, all: Genre[]): string;                       // "Fantasia › Isekai"
export function genreOptions(all: Genre[], categoryIds: number[]): Genre[];         // sem categoria, ou com uma das dadas; em ordem de rótulo
```

- Ao escolher o resultado do TMDB na linha, `tmdbDetails` preenche `categories` e `genres` com
  `suggested`; o dono tira o que quiser antes de classificar. Escolher um título existente mostra
  as categorias e gêneros dele só para leitura.

- [ ] **Passo 1: Testes:**
  - `genreLabel com pai`: isekai (pai fantasia) → `'Fantasia › Isekai'`; sem pai → `'Ação'`.
  - `genreOptions filtra pela categoria`: com `categoryIds []`, isekai fica de fora e ação fica; com `[anime]`, os dois.
  - `toClassify leva categorias e gêneros`: linha nova com `kind 'series'`, `categories [1]`, `genres [2]` → `newTitle` com `categories: [1]` e `genres: [2]`.
  - `filme não tem episódio`: `hasEpisode` de uma linha `movie` com categoria anime → `false`.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/lib/entrada/incoming-view.test.ts src/lib/catalogo/genre-tree.test.ts` → FAIL.
- [ ] **Passo 3:** implemente; visual pelo `impeccable` e `frontend-design`.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (`preview_start` com `web-mock`), em `/entrada`:
  escolher um resultado do TMDB de anime põe Série + Anime + os gêneros; tirar uma etiqueta e classificar
  manda só o que ficou. Capturas em 1280 e 390.
- [ ] **Passo 5: Commit** `feat(web): Entrada com formato, categorias e gêneros`

### Tarefa 10: Editar com categorias, gêneros, tags e coleções

**Files:**
- Modify: `apps/web/src/lib/editor/MetadataForm.svelte`
- Modify: `apps/web/src/lib/ui/ChipInput.svelte` (se o papel da coleção precisar de conteúdo na etiqueta; decidir no `impeccable`)
- Modify: `apps/web/src/mocks/handlers.ts` (`updateTitle` aplica `categories`, `genres` por id, `tags` nas três formas e `collections` nas três formas)
- Test: `apps/web/src/mocks/handlers.test.ts`

- `Fields` passa a guardar `categories: number[]`, `genres: (number | { name })[]`,
  `tags: TagInput[]`, `collections: CollectionRef[]` com `CollectionRef = { id, name, role } |
  { tmdbId, … } | { name, kind }`. O retrato de "não salvo" segue por `JSON.stringify`.
- Gêneros: sugestões de `genreOptions` pelas categorias do formulário, rótulo de `genreLabel`, "Criar 'X'".
- Tags: sugestões sem as de `count` 0 (menos as que casam com palavra-chave do título); a palavra-chave
  clicada entra com `{ tmdbKeywordId, name }` e o nome em inglês.
- Coleções: `allowCreate` passa a `true`; criar entra como `{ name, kind: 'franchise' }` e só nasce ao
  salvar. O texto "Para criar uma nova, use a página Coleções" sai (`MetadataForm.svelte:286`).

- [ ] **Passo 1: Teste** em `handlers.test.ts`: `updateTitle` com `collections: [{ name: 'Cyberpunk' }]` devolve
  uma coleção `Cyberpunk` de `kind` `'franchise'`, e `listCollections` passa a trazê-la; `tags: [{ tmdbKeywordId: 4565, name: 'dystopia' }]` devolve a tag.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/mocks/handlers.test.ts` → FAIL.
- [ ] **Passo 3:** implemente; visual pelo `impeccable` e `frontend-design`.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (mock), em `/titulo/<série>/editar`: criar a
  coleção "Cyberpunk" no campo, salvar, recarregar e ver a etiqueta; trocar o papel; marcar Anime faz
  Isekai aparecer nas sugestões de gêneros. Enter no campo não salva. Capturas em 1280 e 390.
- [ ] **Passo 5: Commit** `feat(web): editar com categorias, gêneros em árvore e criação de coleção`

### Tarefa 11: Página do título, catálogo e início

**Files:**
- Modify: `apps/web/src/routes/titulo/[id]/+page.svelte` (links por id; trilha `collectionPaths`; papel na prateleira)
- Modify: `apps/web/src/lib/catalogo/filters.ts`, `FilterBar.svelte`, `apps/web/src/routes/catalogo/+page.svelte`
- Create: `apps/web/src/lib/catalogo/shelves.ts`; Modify: `apps/web/src/routes/+page.svelte`
- Modify: `apps/web/src/mocks/handlers.ts` (`listTitles` com `category`, `genre` com descendentes, `tag` por id)
- Test: `apps/web/src/lib/catalogo/filters.test.ts`, `apps/web/src/lib/catalogo/shelves.test.ts`

**Interfaces:**
- Produces:

```ts
// filters.ts
export type Filters = { kind: TitleKind | 'all'; category: string; genre: number | null; tag: number | null; year: number | null; q: string };
// URL: ?tipo=series&categoria=anime&genero=12&tag=7&ano=2022&q=…
// shelves.ts
export function categoryShelves(titles: TitleListItem[], categories: Category[]): { category: Category; items: TitleListItem[] }[];   // na ordem de position, só as com títulos
```

- [ ] **Passo 1: Testes:**
  - `toQuery com categoria e ids`: `toQuery({ ...DEFAULT_FILTERS, category: 'anime', genre: 12, tag: 7 })` → `'?categoria=anime&genero=12&tag=7'`.
  - `fromQuery ignora id inválido`: `fromQuery('?genero=abc').genre` → `null`.
  - `categoryShelves`: dois títulos anime e um documentário, categorias na ordem documentário, anime → duas prateleiras nessa ordem; categoria sem título fica de fora.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/lib/catalogo/filters.test.ts src/lib/catalogo/shelves.test.ts` → FAIL.
- [ ] **Passo 3:** implemente; visual pelo `impeccable` e `frontend-design`.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (mock): o início mostra "Animes" e a
  prateleira "Coleções" só com as raízes; num título, o link de um gênero abre o catálogo filtrado e
  a trilha "Marvel › Homem-Aranha" leva às coleções. Capturas em 1280 e 390.
- [ ] **Passo 5: Commit** `feat(web): categorias no início e no catálogo, trilha de coleções no título`

### Tarefa 12: Telas de coleção

**Files:**
- Modify: `apps/web/src/routes/colecoes/+page.svelte` (raízes agrupadas por tipo; criar com nome e tipo)
- Modify: `apps/web/src/routes/colecao/[id]/+page.svelte` (visual por tipo; itens, papéis, filhas, imagem, pais)
- Create: `apps/web/src/lib/colecao/items.ts`
- Modify: `apps/web/src/mocks/handlers.ts`
- Test: `apps/web/src/lib/colecao/items.test.ts`, `apps/web/src/mocks/handlers.test.ts`

**Interfaces:**
- Produces:

```ts
export function byRelease(items: CollectionItem[]): CollectionItem[];          // pelo ano (do título, ou o menor ano da coleção filha); sem ano no fim; estável
export function moveItem(items: CollectionItem[], index: number, delta: -1 | 1): CollectionItem[];
export function toItemsInput(items: CollectionItem[]): ({ titleId: number } | { collectionId: number }) & { role: CollectionRole }[];
```

- Por tipo (spec, "Telas"): Universo e Estúdio com uma prateleira por filha e os títulos soltos;
  Franquia e Saga com os títulos na ordem da história e o papel, a troca "ordem da história / ordem
  de lançamento" (`byRelease`) e as filhas abaixo; Temática em grade. Edição: renomear, tipo,
  adicionar título ou coleção (busca), subir e descer, papel, tirar, trocar imagem (escolhendo um
  título da coleção), apagar. A recusa de ciclo (409) aparece com a mensagem da API.

- [ ] **Passo 1: Testes:** `byRelease` com 2015, sem ano e 2012 → 2012, 2015, sem ano; `moveItem` no
  limite não muda; `toItemsInput` leva o papel. Em `handlers.test.ts`: `updateCollection` com uma filha que fecha ciclo → 409.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/lib/colecao/items.test.ts src/mocks/handlers.test.ts` → FAIL.
- [ ] **Passo 3:** implemente; visual pelo `impeccable` e `frontend-design`.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (mock): criar o universo "Marvel", pôr
  "Homem-Aranha" dentro, ver a prateleira dela; numa franquia, marcar um título como prelúdio, trocar
  para ordem de lançamento e voltar; trocar a imagem pela de um título. Capturas em 1280 e 390, sem rolagem horizontal.
- [ ] **Passo 5: Commit** `feat(web): coleções aninhadas com página por tipo`

### Tarefa 13: Tela Classificação

**Files:**
- Create: `apps/web/src/routes/classificacao/+page.svelte`
- Modify: `apps/web/src/routes/+layout.svelte:26-32` (`manage` ganha `{ href: '/classificacao', label: 'Classificação', icon: <um ícone que já existe em Icon.svelte> }`)
- Modify: `apps/web/src/mocks/handlers.ts`
- Test: `apps/web/src/mocks/handlers.test.ts`

- Três abas (spec, "Telas"): Categorias (ordenar, renomear pt-BR e en, criar, apagar), Gêneros (árvore
  com `genreLabel`: criar filho, mover de pai, prender a uma categoria, renomear, apagar) e Tags
  (renomear pt-BR e en, apagar, contagem de títulos, as de contagem zero visíveis). Apagar pede
  confirmação com o `Confirm.svelte` do editar. As abas são `role="tablist"` com teclado.

- [ ] **Passo 1: Teste** em `handlers.test.ts`: `updateGenre` com `parentId` de um descendente → 409; `updateTag` com `names` troca o nome devolvido por `listTags`.
- [ ] **Passo 2:** Run → FAIL. **Passo 3:** implemente; visual pelo `impeccable` e `frontend-design`.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (mock): pelo menu Gerenciar, abrir
  Classificação, renomear uma tag para pt-BR e ver o nome novo no título; mover Isekai para outro pai.
  Capturas em 1280 e 390.
- [ ] **Passo 5: Commit** `feat(web): tela Classificação com categorias, gêneros e tags`

### Tarefa 14: Ensaio sobre a produção e conferência final

**Files:**
- Modify: `docs/features/api-catalogo.md` e `docs/features/web-telas.md` (as rotas, o formato e as telas novas; as frases sobre tag órfã e sobre `anime` como tipo ficam falsas e saem)

- [ ] `npm run check` verde; `npm run test:mysql` verde; `npm run build` monta.
- [ ] `npm run db:ensaio`: clona o `fcine` no `fcine_test` e aplica a `0004`. Confira na saída e por
  consulta só de leitura no `fcine_test`: 8 títulos, nenhum com `kind = 'anime'`; os dois "Cyberpunk:
  Mercenários" sem categoria (o banco os tem como `series` e sem gênero de anime; o dono marca Anime
  pela tela); os gêneros de hoje desdobrados ("Action & Adventure" virou Ação e Aventura); 40 tags
  com nome `en` e 68 ligações em `tag_tmdb_keywords`; 2 coleções `franchise`, 5 + 1 itens.
- [ ] `DB_DRIVER=sqlite npm run db:trazer`: o SQLite local fica com a cópia migrada; suba a API com
  `DB_DRIVER=sqlite` e confira `/catalogo` e um título no navegador.
- [ ] Releia "Foco da revisão" e confirme o teste de cada linha passando.
- [ ] Diga ao dono, sem implantar: a `0004` roda sozinha na produção no próximo reinício do serviço
  depois da implantação (`scripts/friend-cine.sh update`); o ensaio mostrou as contagens acima; a
  implantação e o push esperam o ok dele.
- [ ] Commit `docs: catálogo com formato, categorias, gêneros, tags e coleções aninhadas`
