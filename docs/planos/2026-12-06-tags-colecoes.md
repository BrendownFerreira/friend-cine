# Tags, coleções e parecidos: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** gêneros e tags escolhidos por etiquetas, coleções (franquias) com ordem e página, e
"Parecidos" calculado por tags e gêneros, com o que der vindo do TMDB.

**Arquitetura:** seis tabelas novas por uma migração `0002` escrita à mão nos dois bancos; o
contrato em `packages/shared` cresce primeiro (com os mocks, que o tipo obriga); a API ganha rotas
em dois arquivos novos (`catalog/tags.ts`, `catalog/collections.ts`) e estende `titles.ts` e o
cliente do TMDB; a web ganha um componente de etiquetas usado no editar e duas telas de coleção.

**Tecnologias:** Fastify 5, Prisma 7, MariaDB e SQLite, Zod, SvelteKit (Svelte 5, runes), Vitest.

**Spec:** `docs/design/2026-12-06-tags-colecoes-design.md` (aprovado pelo dono em 2026-12-06: "Aprovo").

**Conferido em:** 124bd73 feat(web): telas da gestão ocupam a largura e editar remove o título do catálogo

## Restrições globais

- Commits sem `Co-Authored-By` e sem citar ferramenta de IA; nada de `CLAUDE.md`, `.claude/`,
  `.superpowers/`, `.impeccable/` no git.
- **Não rode `npm run db:migracao`**: ele esvazia o banco sombra do servidor do dono. As migrações
  `0002_tags_colecoes` são escritas à mão, uma por banco.
- Não toque o MariaDB real (`fcine`); testes no MySQL usam `fcine_test` com `TEST_DB_DRIVER=mysql`.
- O token do TMDB nunca vai para log, URL de cache nem saída de teste (o cliente já cuida; não mude isso).
- Textos de tela, logs e comentários em português; código novo segue o vizinho (ESM, imports com `.js` na API).
- Palavra-chave do TMDB **nunca** vira tag sem o dono aceitar (anti-objetivo 1 da spec).
- Revincular o TMDB **não** apaga tags nem coleções do título (anti-objetivo 2).
- Tag sem título é apagada no mesmo ato que solta o último título; coleção vazia fica.
- Permissão de toda rota que altera: `requireActor(req)`, igual a `updateTitle`.
- Limites: nome de tag e de coleção até `GENRE_MAX` (100) e `TITLE_NAME_MAX` (255), na API e no banco.

## Onde o plano se afasta da spec

- `getTitle` traz `tags: string[]` e `collections: [{ id, name }]` **dentro do `TitleSchema`**, não
  `tags: [{ id, name }]` e `position` só no detalhe. Porquê: `updateTitle` devolve `Title`, o editar
  recarrega o formulário com essa resposta e a atividade grava `titleOut` como antes/depois; com os
  campos no `TitleSchema` os três ficam certos sem caminho paralelo. O id da tag não é usado por
  nenhuma tela (o filtro do catálogo é por nome), e a posição vem de `getCollection`.
- `createCollection` com TMDB **não baixa** a capa na hora: guarda o caminho relativo
  (`tmdb/w500/<arquivo>`) e a rota `/images` baixa no primeiro pedido, como já faz com o pôster do título.
- O campo de coleções no editar **não** oferece "Criar 'texto'" (a spec põe essa opção no campo de
  etiquetas em geral). Porquê: a spec também diz que nada se cria antes de salvar, e coleção manual
  nova precisaria de id; a criação manual fica em `/colecoes`. Gêneros e tags oferecem "Criar".

## Foco da revisão

1. Dois cliques em "Salvar" ou duas abas salvando a mesma tag nova ao mesmo tempo: a segunda acha a
   tag pelo nome dobrado e não estoura o único (teste `tag nova concorrente não duplica`, Tarefa 3).
2. Tag digitada com outra caixa ou acento ("Distopia" e "distopia", "Ficção" e "Ficcao"): vira a
   mesma tag, com o nome da primeira gravação (teste `tag com caixa e acento diferentes é a mesma`, Tarefa 3).
3. Dono tira um filme da coleção do TMDB e roda o lote: o filme não volta (teste `lote pula recusa`, Tarefa 5).
4. Título apagado do catálogo com tags e coleções: as ligações somem e a tag órfã some junto
   (teste `apagar título solta tags e coleções`, Tarefa 3).
5. TMDB fora do ar no lote: o lote para com 503 e o que já entrou fica (teste `lote para no TMDB fora`, Tarefa 5).

---

### Tarefa 1: Tabelas e migrações

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/mysql/migrations/0002_tags_colecoes/migration.sql`
- Create: `apps/api/prisma/sqlite/migrations/0002_tags_colecoes/migration.sql`
- Generated: `apps/api/prisma/sqlite/schema.prisma` (por `npm run db:gerar`)
- Modify: `apps/api/test/db.helpers.ts:41` (`TABELAS`)
- Test: `apps/api/test/catalog/tags-colecoes-banco.test.ts`

**Interfaces:**
- Produces: modelos Prisma `Tag`, `TitleTag`, `TmdbKeywordName`, `Collection`, `CollectionItem`,
  `CollectionRefusal`; relações `Title.tags`, `Title.collectionItems`. `activity.entity` aceita `'collection'`.

Colunas (nomes SQL em snake_case, como as tabelas de hoje):

| Tabela | Colunas | Únicos e chaves |
|---|---|---|
| `tags` | `id`, `name` varchar(100), `name_fold` varchar(100), `created_at` | único `name_fold` |
| `title_tags` | `id`, `title_id`, `tag_id` | único (`title_id`,`tag_id`); FK com `ON DELETE CASCADE` nos dois |
| `tmdb_keyword_names` | `id`, `tmdb_keyword_id` int, `name` varchar(100) | único `tmdb_keyword_id` |
| `collections` | `id`, `name` varchar(255), `name_fold` varchar(255), `tmdb_collection_id` int nulo, `poster_path`, `backdrop_path` nulos, `created_at`, `updated_at` | únicos `name_fold` e `tmdb_collection_id` |
| `collection_items` | `id`, `collection_id`, `title_id`, `position` int | único (`collection_id`,`title_id`); CASCADE nos dois |
| `collection_refusals` | `id`, `collection_id`, `title_id` | único (`collection_id`,`title_id`); CASCADE nos dois |

- No MariaDB, `name_fold` das duas tabelas usa `utf8mb4_nopad_bin`, como `titles.name_fold` na `0001`.
- O CHECK `activity_entity_ck` ganha `'collection'`. MariaDB: `ALTER TABLE activity DROP CONSTRAINT
  activity_entity_ck, ADD CONSTRAINT activity_entity_ck CHECK (entity COLLATE utf8mb4_bin IN (…,'room','collection'))`.
  SQLite não altera CHECK: recrie `activity` (`CREATE TABLE activity_novo` com a definição da `0001`
  linha 201 e a lista nova, `INSERT … SELECT`, `DROP`, `ALTER TABLE … RENAME`, e recrie os índices
  de `activity` que a `0001` cria), dentro de `PRAGMA foreign_keys=OFF` / `ON`.
- `apps/api/src/db/copiar.ts` **não muda**: ele copia do banco da versão 2, que não tem estas tabelas.

- [ ] **Passo 1: Escreva o teste** `tags-colecoes-banco.test.ts`, no molde de um vizinho que usa `testDb()`:

```ts
const agora = new Date();
const atividade = (entity: string) => ({ at: agora, createdAt: agora, updatedAt: agora, actor: 'Ana', entity, entityId: 1, action: 'create', summary: 's' });
it('nome dobrado de tag é único', async () => {
  await db.tag.create({ data: { name: 'Distopia', nameFold: 'distopia', createdAt: agora } });
  await expect(db.tag.create({ data: { name: 'distopia', nameFold: 'distopia', createdAt: agora } })).rejects.toThrow();
});
it('atividade aceita a entidade collection e recusa outra', async () => {
  await db.activity.create({ data: atividade('collection') });
  await expect(db.activity.create({ data: atividade('colecao') })).rejects.toThrow();
});
it('apagar título apaga ligações de tag, coleção e recusa', async () => {
  // cria título, tag, coleção, title_tags, collection_items e collection_refusals; apaga o título
  expect(await db.titleTag.count()).toBe(0);
  expect(await db.collectionItem.count()).toBe(0);
  expect(await db.collectionRefusal.count()).toBe(0);
  expect(await db.tag.count()).toBe(1); // a tag em si fica; quem apaga a órfã é a API (Tarefa 3)
});
```

`activity` pede `at`, `createdAt` e `updatedAt` sem padrão (`schema.prisma:226-237`); os modelos novos seguem o mesmo estilo de datas sem padrão no banco.

- [ ] **Passo 2: Rode e veja falhar**

Run: `npx vitest run apps/api/test/catalog/tags-colecoes-banco.test.ts`
Expected: FAIL, `db.tag` indefinido.

- [ ] **Passo 3: Modelos no `schema.prisma`, `npm run db:gerar` (gera o schema do SQLite e os clientes) e as duas `migration.sql`.**
  Acrescente as seis tabelas em `TABELAS` de `db.helpers.ts`, filhas antes das mães:
  `'title_tags', 'collection_items', 'collection_refusals'` no começo da lista e
  `'tags', 'collections', 'tmdb_keyword_names'` logo antes de `'titles'`.

- [ ] **Passo 4: Rode nos dois bancos**

Run: `npx vitest run apps/api/test/catalog/tags-colecoes-banco.test.ts`
Run: `TEST_DB_DRIVER=mysql npx vitest run apps/api/test/catalog/tags-colecoes-banco.test.ts`
Expected: PASS nos dois. Depois, `npx vitest run apps/api` inteiro, para provar que a `activity`
recriada no SQLite não quebrou os testes de atividade.

- [ ] **Passo 5: Commit** `feat(api): tabelas de tags e coleções`

### Tarefa 2: Contrato, mapeador e mocks

**Files:**
- Modify: `packages/shared/src/domain/enums.ts:39` (`'collection'` em `ActivityEntity`)
- Modify: `packages/shared/src/domain/entities.ts` (`TitleSchema`; novos `CollectionSchema`, `CollectionDetailSchema`, `NameCountSchema`)
- Modify: `packages/shared/src/api/routes.ts` (`TitleInput`, `listTitles`, `tmdbDetails`, rotas novas)
- Modify: `apps/api/src/catalog/mappers.ts` (`WITH_GENRES` → `TITLE_INCLUDE`, `TitleRow`, `toTitle`, `toCollection`)
- Modify: os outros usos de `WITH_GENRES` em `apps/api/src/catalog/titles.ts`, `catalog/delete.ts`, `media/service.ts`
- Modify: `apps/web/src/lib/atividade/activity-view.ts:6,9` (`collection: 'coleção'`, artigo `'a'`)
- Modify: `apps/web/src/mocks/fixtures.ts`, `apps/web/src/mocks/handlers.ts`
- Test: `apps/web/src/mocks/handlers.test.ts`, `apps/web/src/lib/atividade/activity-view.test.ts`

**Interfaces:**
- Produces (shared):

```ts
// TitleSchema ganha:
tags: z.array(z.string()),
collections: z.array(z.object({ id: z.number().int().positive(), name: z.string() })),

export const NameCountSchema = z.object({ name: z.string(), count: z.number().int().nonnegative() });
export const CollectionSchema = z.object({
  id: z.number().int().positive(), name: z.string(), tmdbCollectionId: z.number().int().nullable(),
  posterUrl: z.string().nullable(), backdropUrl: z.string().nullable(), count: z.number().int().nonnegative(),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
});
export const CollectionDetailSchema = CollectionSchema.extend({ titles: z.array(TitleListItemSchema) }); // em ordem de posição

// TitleInput ganha:
tags: z.array(z.object({ name: z.string().trim().min(1).max(GENRE_MAX), tmdbKeywordId: z.number().int().positive().optional() })).optional(),
collections: z.array(z.union([
  z.object({ id: z.number().int().positive() }),
  z.object({ tmdbId: z.number().int().positive(), name: z.string().trim().min(1).max(TITLE_NAME_MAX), posterPath: z.string().nullable(), backdropPath: z.string().nullable() }),
])).optional(),

// listTitles.query ganha: tag: z.string().optional(), collection: z.coerce.number().int().positive().optional()
// tmdbDetails.response ganha:
collection: z.object({ tmdbId: z.number().int(), name: z.string(), posterPath: z.string().nullable(), backdropPath: z.string().nullable() }).nullable(),
keywords: z.array(z.object({ tmdbId: z.number().int(), name: z.string(), tagName: z.string().nullable() })),
```

| Rota | Método e caminho | Entrada | Resposta |
|---|---|---|---|
| `listGenres` | GET `/api/v1/genres` | query `q?` | `{ items: NameCount[] }` |
| `listTags` | GET `/api/v1/tags` | query `q?` | `{ items: NameCount[] }` |
| `listCollections` | GET `/api/v1/collections` | `pagination`, `q?` | `paginated(CollectionSchema)` |
| `getCollection` | GET `/api/v1/collections/:id` | `idParams` | `CollectionDetailSchema` |
| `createCollection` | POST `/api/v1/collections` | `{ name, tmdbCollectionId?, posterPath?, backdropPath? }` | `CollectionSchema` |
| `updateCollection` | PATCH `/api/v1/collections/:id` | `{ name?, order?: number[] }` | `CollectionSchema` |
| `deleteCollection` | DELETE `/api/v1/collections/:id` | `idParams` | `ok` |
| `getSimilar` | GET `/api/v1/titles/:id/similar` | `idParams` | `{ items: TitleListItem[] }` |
| `fillCollectionsFromTmdb` | POST `/api/v1/collections/tmdb-fill` | — | `{ added: number, collections: [{ id, name, added }] }` |

- `TITLE_INCLUDE` = o `WITH_GENRES` de hoje mais `tags: { select: { tag: { select: { name } } }, orderBy: { tag: { name: 'asc' } } }`
  e `collectionItems: { select: { collection: { select: { id, name } } }, orderBy: { collection: { name: 'asc' } } }`.
- Mocks: `impl` é `Record<keyof typeof routes, …>`, então cada rota nova precisa de uma entrada já
  nesta tarefa. Fixtures: cada título ganha `tags` e `collections`; dê tags em comum a "Nave Mãe" e
  outro título, e uma coleção com dois títulos, para as telas terem o que mostrar.

- [ ] **Passo 1: Testes.** Em `handlers.test.ts`, no `it('rotas de leitura…')`, acrescente
  `await ok('listGenres'); await ok('listTags'); await ok('listCollections'); await ok('getCollection', { params: { id: 1 } }); await ok('getSimilar', { params: { id: 1 } });`
  e um `it` novo que faz `updateTitle` com `tags: [{ name: 'Distopia' }]` e espera `tags` igual a `['Distopia']` na resposta.
  Em `activity-view.test.ts`, um caso de entidade `collection` com o texto esperado no formato dos casos vizinhos.

- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/mocks/handlers.test.ts src/lib/atividade/activity-view.test.ts`
  Expected: FAIL (rota inexistente no `routes`).

- [ ] **Passo 3:** contrato, mapeador (renomeie as 8 linhas de `WITH_GENRES`), `toCollection` e mocks.

- [ ] **Passo 4:** Run: `npm run check`
  Expected: verde. Confira `git grep -n "WITH_GENRES" -- apps/api/src` sem saída (hoje: 8 linhas).
  As rotas novas ainda não existem na API; nenhum teste da API as chama até a Tarefa 3.

- [ ] **Passo 5: Commit** `feat(shared): contrato de tags, coleções e parecidos`

### Tarefa 3: Tags e gêneros na API

**Files:**
- Create: `apps/api/src/catalog/tags.ts` (`tagRoutes(app)`, `setTitleTags(tx, titleId, tags)`, `dropOrphanTags(tx)`)
- Modify: `apps/api/src/catalog/titles.ts` (`updateTitle` chama `setTitleTags`; `listTitles` filtro `tag`)
- Modify: `apps/api/src/catalog/delete.ts` (chama `dropOrphanTags(tx)` depois de apagar o título)
- Modify: `apps/api/src/catalog/plugin.ts` (registra `tagRoutes`)
- Test: `apps/api/test/catalog/tags.test.ts`

**Interfaces:**
- Consumes: modelos da Tarefa 1; `fold` de `titles.ts`.
- Produces: `setTitleTags(tx: Tx, titleId: number, tags: { name: string; tmdbKeywordId?: number }[]): Promise<void>`.

Regras: tag achada por `fold(name)`; inexistente, cria com o nome digitado (a criação concorrente que
estoura o único cai no `findUnique` de novo, com `isUniqueViolation`); com `tmdbKeywordId`, `upsert`
em `tmdb_keyword_names` com o nome aceito; nomes repetidos na mesma lista contam uma vez; ao fim,
`dropOrphanTags` apaga tags sem `title_tags`. `listGenres`/`listTags` devolvem nome e contagem,
ordenados por contagem desc e nome, filtrados por `q` no nome dobrado, até 50.

- [ ] **Passo 1: Testes** em `tags.test.ts` (molde: `apps/api/test/catalog/titles.test.ts`, com `makeApp`, `seedMovie`, `actorHeaders`):
  - `salva tags e devolve em ordem de nome`: PATCH com `tags: [{name:'Distopia'},{name:'Baseado em livro'}]` → `tags` `['Baseado em livro','Distopia']`.
  - `tag com caixa e acento diferentes é a mesma`: dois títulos, `'Ficção'` e `'ficcao'` → `db.tag.count()` 1 e os dois com `['Ficção']`.
  - `tag nova concorrente não duplica`: dois PATCH em `Promise.all` com a mesma tag nova → os dois 200 e `db.tag.count()` 1.
  - `tag sem título é apagada`: tira a tag do único título → `db.tag.count()` 0.
  - `apagar título solta tags e coleções`: título com tag exclusiva apagado por `DELETE /titles/:id` → `db.tag.count()` 0.
  - `palavra-chave aceita vira tradução lembrada`: `tags: [{name:'Distopia', tmdbKeywordId: 4565}]` → `db.tmdbKeywordName.findUnique({where:{tmdbKeywordId:4565}})` com `name` `'Distopia'`; aceitar de novo como `'Distópico'` atualiza.
  - `revincular TMDB não mexe nas tags`: PATCH só com `tmdbId` novo → `tags` iguais às de antes.
  - `listTags conta e filtra`: com 2 títulos em `Distopia` e 1 em `Drama`, `GET /tags?q=dis` → `[{name:'Distopia',count:2}]`.
  - `listGenres conta`: mesmo formato, sobre `title_genres`.
  - `filtro tag no catálogo`: `GET /titles?tag=distopia` traz só os 2 (o filtro compara pelo nome dobrado).
  - `atividade guarda tags no antes e depois`: a linha de atividade do PATCH tem `before.tags` `[]` e `after.tags` `['Distopia']`.
  - `sem apelido não salva`: PATCH com tags sem `actorHeaders` → 400 "Informe seu apelido", como os vizinhos.

- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/catalog/tags.test.ts` → FAIL (404 nas rotas e tags ignoradas).
- [ ] **Passo 3:** `tags.ts`, ligação em `titles.ts`, `delete.ts` e `plugin.ts`.
- [ ] **Passo 4:** Run o mesmo arquivo, e com `TEST_DB_DRIVER=mysql` → PASS nos dois.
- [ ] **Passo 5: Commit** `feat(api): tags dos títulos e listas de gêneros e tags`

### Tarefa 4: Coleções na API

**Files:**
- Create: `apps/api/src/catalog/collections.ts` (`collectionRoutes(app)`, `setTitleCollections(tx, title, refs)`, `findOrCreateTmdbCollection(tx, ref)`, `collectionName(tmdbName)`)
- Modify: `apps/api/src/catalog/titles.ts` (`updateTitle` chama `setTitleCollections`; `listTitles` filtro `collection`; `export` de `imageRel`)
- Modify: `apps/api/src/catalog/plugin.ts`
- Test: `apps/api/test/catalog/collections.test.ts`

**Interfaces:**
- Consumes: Tarefa 1; `imageRel` (passa a ser exportado), `toCollection` da Tarefa 2.
- Produces: `findOrCreateTmdbCollection(tx: Tx, ref: { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null }, firstYear?: number | null): Promise<{ id: number; created: boolean }>`
  (usado pela Tarefa 5) e `addToCollection(tx: Tx, collectionId: number, titleId: number): Promise<boolean>` (`false` se já estava).

Regras:
- `collectionName`: tira no fim `': Coleção'`, `' - Coleção'`, `' Coleção'`, `' Collection'` (sem diferenciar caixa) e apara.
- `findOrCreateTmdbCollection`: por `tmdb_collection_id`; senão, coleção com o mesmo `name_fold` e
  `tmdb_collection_id` nulo ganha o id; com o mesmo `name_fold` e outro id, o nome vira `"<nome> (<ano>)"`
  com o ano do título que a trouxe (sem ano: `"<nome> (TMDB <tmdbId>)"`); senão cria. Pôster e fundo por `imageRel`.
- `addToCollection`: posição = quantos itens da coleção têm ano ≤ ao do título (sem ano vai ao fim);
  os de posição ≥ sobem 1; renumere de 0 a n-1 em seguida. Apaga a recusa do par, se houver.
- `setTitleCollections` substitui: os que saem são apagados; se a coleção tem `tmdb_collection_id`,
  grava a recusa do par. Os que ficam mantêm a posição.
- `updateCollection.order`: precisa conter exatamente os ids dos títulos da coleção (senão 400 `VALIDATION`); grava posição pelo índice.
- `deleteCollection` apaga só o grupo (itens e recusas por cascata).
- Atividade `entity: 'collection'` em criar, editar (nome ou ordem) e apagar, com antes/depois de `toCollection`.
- Nome repetido (pelo `name_fold`) em `createCollection` sem TMDB ou `updateCollection`: 409 `CONFLICT` "Já existe uma coleção com esse nome".

- [ ] **Passo 1: Testes** em `collections.test.ts`:
  - `nome do TMDB perde o sufixo`: `collectionName('Jogos Vorazes: Coleção')` → `'Jogos Vorazes'`; também `'Alien - Coleção'`, `'Alien Collection'`.
  - `salvar título com coleção do TMDB cria e põe na ordem do ano`: três filmes de 2012, 2015 e 2013, cada um salvo com `collections: [{tmdbId:131635, name:'Jogos Vorazes: Coleção', posterPath:'/c.jpg', backdropPath:null}]` → `GET /collections/:id` traz os títulos na ordem 2012, 2013, 2015, `db.collection.count()` 1 e `posterUrl` `'/images/tmdb/w500/c.jpg'` (confira o prefixo com o `posterUrl` que o teste de títulos já espera).
  - `coleção manual com o mesmo nome adota o id do TMDB`: `createCollection {name:'Jogos Vorazes'}` e depois o salvar do item anterior → `count` 1 e `tmdbCollectionId` 131635.
  - `mesmo nome com outro id leva o ano`: coleção `Alien` com id 1 e outra chegada `Alien` id 2 de um filme de 1979 → nome `'Alien (1979)'`.
  - `createCollection com o mesmo tmdb devolve a existente`: duas chamadas → mesmo `id`, `count` 1.
  - `tirar título de coleção do TMDB grava recusa; pôr de novo apaga`.
  - `título em duas coleções`: `collections: [{id:a},{id:b}]` → `collections` com os dois na resposta do título.
  - `reordenar`: `order` invertido → `getCollection` na ordem nova; `order` com id faltando → 400.
  - `renomear para nome existente dá 409`.
  - `apagar coleção mantém os títulos`: `db.title.count()` igual ao de antes.
  - `filtro collection no catálogo`: `GET /titles?collection=<id>` traz só os membros.
  - `atividade da coleção`: criar → linha com `entity` `'collection'` e `action` `'create'`.
  - `sem apelido não cria`: POST sem `actorHeaders` → 400 "Informe seu apelido".
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/catalog/collections.test.ts` → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** o mesmo arquivo nos dois bancos → PASS.
- [ ] **Passo 5: Commit** `feat(api): coleções com ordem e ligação ao TMDB`

### Tarefa 5: TMDB traz coleção e palavras-chave; preenchimento em lote

**Files:**
- Modify: `apps/api/src/tmdb/client.ts` (`details` com `append_to_response: 'keywords'`)
- Modify: `apps/api/src/tmdb/routes.ts` (preenche `tagName` lendo `tmdb_keyword_names` por `app.db`)
- Modify: `apps/api/src/catalog/collections.ts` (rota `fillCollectionsFromTmdb`)
- Modify: `apps/api/src/catalog/plugin.ts` (passa `ctx.tmdb` a `collectionRoutes`)
- Test: `apps/api/test/catalog/tmdb.test.ts`, `apps/api/test/catalog/collections.test.ts`

**Interfaces:**
- Consumes: `findOrCreateTmdbCollection` e `addToCollection` (Tarefa 4).
- Produces: `TmdbDetails` com `collection` e `keywords` (no cliente, `tagName: null`; a rota preenche).
  `collectionRoutes(app, opts: { tmdb: TmdbClient; intervalMs?: number })`, padrão 300 ms.

Formas medidas na spec: filme traz `belongs_to_collection {id, name, poster_path, backdrop_path}` e
`keywords.keywords [{id, name}]`; série não traz coleção e as palavras-chave vêm em `keywords.results`.
Item fora dessa forma é descartado, como o cliente já faz com gêneros.

Lote: filmes com `tmdbKind = 'movie'` e `tmdbId`, em ordem de id; para cada um, `details` (com o cache
do cliente), espera `intervalMs` entre pedidos que foram à rede; com coleção, `findOrCreateTmdbCollection`
e `addToCollection`, pulando o par com recusa. Erro do TMDB (`AppError` 503) para o lote e responde 503;
o que já entrou fica gravado (uma transação por título). Atividade: uma linha `entity: 'collection'`,
`action: 'tmdb-fill'`, resumo com o total.

- [ ] **Passo 1: Testes.**
  Em `tmdb.test.ts`:
  - `detalhe do filme traz coleção e palavras-chave`: dublê responde `{...movie, belongs_to_collection:{id:131635,name:'Jogos Vorazes: Coleção',poster_path:'/c.jpg',backdrop_path:null}, keywords:{keywords:[{id:4565,name:'dystopia'}]}}` → `collection` `{tmdbId:131635,name:'Jogos Vorazes: Coleção',posterPath:'/c.jpg',backdropPath:null}`, `keywords` `[{tmdbId:4565,name:'dystopia',tagName:null}]` e `urlOf(f).searchParams.get('append_to_response')` `'keywords'`.
  - `série lê keywords.results e não tem coleção`: → `collection` `null`, `keywords` com o item.
  - `palavra-chave com tradução lembrada`: com `tmdb_keyword_names` (4565, 'Distopia') no banco → `tagName` `'Distopia'`.
  Em `collections.test.ts` (dublê de `fetch` como em `tmdb.test.ts`, `intervalMs: 0`):
  - `lote põe filmes na coleção do TMDB`: dois filmes vinculados da mesma coleção → resposta `{added:2, collections:[{name:'Jogos Vorazes', added:2, …}]}`.
  - `lote pula recusa`: com recusa do par → `added` 0.
  - `lote não duplica quem já está`: segunda rodada → `added` 0.
  - `lote para no TMDB fora`: o dublê devolve 500 no segundo filme → 503, e o primeiro continua na coleção.
- [ ] **Passo 2:** Run os dois arquivos → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** os dois arquivos nos dois bancos → PASS.
- [ ] **Passo 5: Commit** `feat(api): coleção e palavras-chave do TMDB e preenchimento em lote`

### Tarefa 6: Parecidos

**Files:**
- Modify: `apps/api/src/catalog/titles.ts` (rota `getSimilar`)
- Test: `apps/api/test/catalog/similar.test.ts`

**Interfaces:**
- Produces: `GET /api/v1/titles/:id/similar` → `{ items: TitleListItem[] }`, até 12.

Algoritmo: candidatos = títulos ≠ o próprio e fora de toda coleção do título. Pontos = 2 × tags em
comum + 1 × gêneros em comum (gênero comparado pelo nome exato, como o filtro de hoje). Ordem:
pontos desc, `|ano − ano do título|` asc (sem ano conta como distância infinita), nome. Com nenhum
candidato pontuado, devolve os do mesmo `kind` por `createdAt` desc. `previewUrl` do item como o
`listTitles` monta hoje (reaproveite a mesma função).

- [ ] **Passo 1: Testes** `similar.test.ts`:
  - `tag vale mais que gênero`: A (tags Distopia; gênero Ação), B (Distopia), C (Ação) → `getSimilar(A)` em ordem `[B, C]`.
  - `empate pelo ano mais próximo`.
  - `não repete a coleção`: B na mesma coleção de A → B fora.
  - `sem pontos cai no mesmo tipo`: A sem tags nem gêneros → itens do mesmo `kind`, sem A.
  - `limite de 12`.
  - `título inexistente dá 404`.
- [ ] **Passo 2:** Run: `npx vitest run apps/api/test/catalog/similar.test.ts` → FAIL.
- [ ] **Passo 3:** implemente (consulta com tags e gêneros dos candidatos e conta em memória;
  `shortcut: conta em memória sobre o catálogo inteiro, trocar por SQL agregado se passar de alguns milhares de títulos`).
- [ ] **Passo 4:** PASS nos dois bancos.
- [ ] **Passo 5: Commit** `feat(api): parecidos por tags e gêneros`

### Tarefa 7: Campo de etiquetas

**Files:**
- Create: `apps/web/src/lib/ui/chips.ts` (lógica pura) e `apps/web/src/lib/ui/ChipInput.svelte`
- Test: `apps/web/src/lib/ui/chips.test.ts`

**Interfaces:**
- Produces:

```ts
// chips.ts
export type Suggestion = { label: string; hint?: string };
/** Sugestões que casam com o texto (dobrado, sem acento), sem as já escolhidas; "Criar" no fim quando nada casa exato. */
export function chipOptions(text: string, chosen: string[], suggestions: Suggestion[], allowCreate: boolean):
  { label: string; hint?: string; create: boolean }[];
export const sameChip: (a: string, b: string) => boolean; // compara dobrado
```

```ts
// ChipInput.svelte
type Props = {
  id: string; label: string; values: string[];            // $bindable
  suggestions: Suggestion[]; allowCreate?: boolean;       // padrão true
  describedby?: string; max?: number;                     // max = GENRE_MAX por etiqueta
  inputEl?: HTMLInputElement;                             // $bindable, para o editar pôr texto e selecionar
};
```

Comportamento (spec, "Campo de etiquetas"): combobox com `role="combobox"`, `aria-expanded`,
`aria-controls` na lista `role="listbox"`, `aria-activedescendant`; setas movem, Enter adiciona a
opção ativa (sem lista aberta e com texto, adiciona o texto), Escape fecha, Backspace no campo vazio
remove a última etiqueta; cada etiqueta tem botão "Remover <nome>". Enter **nunca** envia o
formulário (`keydown` com `preventDefault`). `<label for={id}>` fora do contêiner, que tem botões.
O visual passa pelo `impeccable` dentro do sistema atual (cores e raios de `Button.svelte` e dos campos do `MetadataForm`).

- [ ] **Passo 1: Testes** `chips.test.ts`:
  - `filtra por texto dobrado`: `chipOptions('fic', [], [{label:'Ficção científica'}], true)` → primeiro item `label` `'Ficção científica'`, `create` `false`, e o último `{label:'fic', create:true}`.
  - `não oferece o que já foi escolhido`: `chosen ['Drama']` tira `'Drama'` das opções.
  - `sem criar quando casa exato`: `chipOptions('drama', [], [{label:'Drama'}], true)` → nenhum `create`.
  - `allowCreate false nunca cria`.
  - `texto vazio lista as sugestões`.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/lib/ui/chips.test.ts` → FAIL.
- [ ] **Passo 3:** `chips.ts` e `ChipInput.svelte`.
- [ ] **Passo 4:** PASS; `npm run check` verde.
- [ ] **Passo 5: Commit** `feat(web): campo de etiquetas`

### Tarefa 8: Editar com gêneros, tags e coleções

**Files:**
- Modify: `apps/web/src/lib/editor/MetadataForm.svelte` (`Fields`, `from`, `fill`, `save`, marcação de Gêneros)
- Modify: `apps/web/src/mocks/handlers.ts` (`updateTitle` aplica `tags` e `collections`; `tmdbDetails` com coleção e palavras-chave)
- Test: `apps/web/src/mocks/handlers.test.ts`

**Interfaces:**
- Consumes: `ChipInput` (Tarefa 7), rotas `listGenres`, `listTags`, `listCollections` e `tmdbDetails` estendido (Tarefa 2).

- `Fields.genres` vira `string[]`; ganha `tags: string[]` e `collections: CollectionRef[]`, em que
  `CollectionRef = { id: number; name: string } | { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null }`.
  O retrato de "não salvo" (`saved`/`now()`) continua por `JSON.stringify` e cobre os três.
- Palavras-chave do TMDB: guardadas em `$state` do último `tmdbDetails` (no `fill`) ou, ao abrir um
  título vinculado, num `tmdbDetails` pedido em segundo plano (falha calada: as sugestões somem, o
  formulário segue). Aparecem como botões abaixo de Tags, já com `tagName` quando há. Clicar põe o nome
  no campo de Tags e o seleciona (`inputEl.select()`); a tag sai com `tmdbKeywordId` se o texto aceito
  veio desse clique (guarde o par texto→id até salvar).
- Coleções: o `ChipInput` de coleções sugere `listCollections` (nomes) e, para título vinculado, a
  coleção do TMDB como sugestão de um clique. No `fill`, a coleção do TMDB entra como etiqueta
  (forma `tmdbId`), só se nenhuma etiqueta já tem esse nome. Escolher coleção que não existe cria
  pela forma `{ id }` só depois de `createCollection`; para não criar antes de salvar, `allowCreate`
  fica `false` nas coleções e a criação manual é pela tela `/colecoes` (Tarefa 10).
- `save` manda `genres`, `tags` (`{name, tmdbKeywordId?}`) e `collections` (`{id}` ou a forma `tmdbId`).

- [ ] **Passo 1: Teste** em `handlers.test.ts`: `tmdbDetails` do mock traz `collection` e `keywords`
  no formato do contrato (o `call` já valida com o schema de resposta); `updateTitle` com
  `collections: [{tmdbId: 131635, name: 'Jogos Vorazes', posterPath: null, backdropPath: null}]` devolve
  `collections` com um item de `name` `'Jogos Vorazes'`.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/mocks/handlers.test.ts` → FAIL.
- [ ] **Passo 3:** mocks e `MetadataForm`.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (`preview_start` com `web-mock`), em
  `/titulo/2/editar`: escolher um resultado do TMDB põe a coleção como etiqueta; clicar numa palavra-chave
  põe o texto selecionado em Tags; Enter no campo de Tags **não** salva (o botão Salvar continua com
  "alterações não salvas"); salvar e recarregar mantém as três listas. Capturas em 1280 e 390.
- [ ] **Passo 5: Commit** `feat(web): editar com etiquetas de gêneros, tags e coleções`

### Tarefa 9: Página do título, catálogo e início

**Files:**
- Modify: `apps/web/src/routes/titulo/[id]/+page.svelte` (`loadSimilar` → `getSimilar`; trilho por coleção; tags e gêneros como links)
- Modify: `apps/web/src/lib/catalogo/filters.ts` (`Filters.tag`, `?tag=`), `apps/web/src/lib/catalogo/FilterBar.svelte`, `apps/web/src/routes/catalogo/+page.svelte` (manda `tag` ao `listTitles`)
- Modify: `apps/web/src/routes/+page.svelte` (trilho "Coleções")
- Create: `apps/web/src/lib/catalogo/CollectionRail.svelte` (capas de coleção; o `TitleRail` só aceita `TitleListItem`)
- Modify: `apps/web/src/mocks/handlers.ts` (`listTitles` com `tag` e `collection`)
- Test: `apps/web/src/lib/catalogo/filters.test.ts`

**Interfaces:**
- Consumes: `getSimilar`, `getCollection`, `listCollections`, `listTags` (Tarefa 2).
- Produces: `Filters = { kind; genre; tag: string; year; q }`, `DEFAULT_FILTERS.tag = ''`, parâmetro de URL `tag`.

- Trilhos da coleção: para cada `title.collections`, `getCollection(id)`; os títulos em ordem, com o
  próprio título incluído e marcado (`aria-current="true"` no cartaz dele, se o `TitleRail` permitir;
  senão, sem marca), com `more` = `/colecao/<id>`. Um trilho por coleção, antes de "Parecidos".
- Parecidos: `getSimilar`; o trilho só aparece com 2 ou mais itens, como hoje.
- Links: cada gênero → `/catalogo?genero=<nome>`, cada tag → `/catalogo?tag=<nome>` (pelo `toQuery`).
- Catálogo: o `FilterBar` ganha o seletor de tag (opções de `listTags`), ao lado do de gênero.
- Início: trilho "Coleções" depois de "Adicionados recentemente", com `listCollections` (`pageSize` 20),
  só com 1 ou mais coleções que tenham título; "Ver todas" leva a `/colecoes`.

- [ ] **Passo 1: Testes** em `filters.test.ts`: `toQuery({...DEFAULT_FILTERS, tag: 'Distopia'})` → `'?tag=Distopia'`;
  `fromQuery('?tag=%20Distopia%20').tag` → `'Distopia'`; `fromQuery('').tag` → `''`.
- [ ] **Passo 2:** Run: `npx vitest run --project @friend-cine/web src/lib/catalogo/filters.test.ts` → FAIL.
- [ ] **Passo 3:** implemente.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (mock): `/titulo/<id de um título da coleção do fixture>`
  mostra o trilho da coleção antes de "Parecidos", e o link de uma tag abre o catálogo filtrado com
  só os títulos dela; o início mostra "Coleções". Capturas em 1280 e 390.
- [ ] **Passo 5: Commit** `feat(web): coleções e parecidos na página do título, tag no catálogo`

### Tarefa 10: Telas de coleção

**Files:**
- Create: `apps/web/src/routes/colecoes/+page.svelte`
- Create: `apps/web/src/routes/colecao/[id]/+page.svelte` e `+page.ts` (o mesmo `load` de `titulo/[id]/+page.ts`)
- Modify: `apps/web/src/routes/+layout.svelte:26-30` (`manage` ganha `{ href: '/colecoes', label: 'Coleções', icon: 'grid' }`)
- Modify: `apps/web/src/mocks/handlers.ts` (as rotas de coleção agem sobre as fixtures)
- Test: `apps/web/src/mocks/handlers.test.ts`

**Interfaces:**
- Consumes: `listCollections`, `createCollection`, `getCollection`, `updateCollection`, `deleteCollection`, `fillCollectionsFromTmdb`.

- `/colecoes`: grade de capas com nome e "N títulos"; formulário "Nova coleção" (nome); botão "Buscar
  coleções no TMDB" que chama o lote, fica desabilitado com "Buscando…" durante o pedido e mostra o
  resultado ("3 títulos entraram em 2 coleções" ou "Nenhum título novo") num `role="status"`; sem
  apelido, as ações pedem o apelido como as outras telas de gestão.
- `/colecao/[id]`: capa, nome editável (salvar com Enter ou botão; 409 mostra a mensagem da API),
  lista em ordem com "Subir"/"Descer" (manda `order` inteiro) e "Tirar da coleção" (por `updateTitle`
  do título com as coleções dele menos esta, que grava a recusa no TMDB); "Apagar coleção" com o
  `Confirm.svelte` do editar, que volta para `/colecoes`.
- Layout das duas pelo `impeccable`, no sistema atual, com a largura das telas de gestão do commit 124bd73.

- [ ] **Passo 1: Teste** em `handlers.test.ts`: criar coleção, `updateCollection` com `order` invertido
  e `getCollection` na ordem nova; `deleteCollection` e `getCollection` dá 404.
- [ ] **Passo 2:** Run → FAIL.
- [ ] **Passo 3:** mocks e as duas telas.
- [ ] **Passo 4:** PASS; `npm run check` verde. No navegador (mock), o caminho de quem chega: abrir o
  menu Gerenciar, ir em Coleções, abrir uma, subir um título, recarregar e ver a ordem mantida;
  "Buscar coleções no TMDB" mostra o resultado. Capturas em 1280 e 390, sem rolagem horizontal.
- [ ] **Passo 5: Commit** `feat(web): telas de coleções`

### Tarefa 11: Conferência final

- [ ] `npm run check` verde (tsc, svelte-check, eslint, vitest).
- [ ] `TEST_DB_DRIVER=mysql npx vitest run apps/api` verde.
- [ ] `npm run build` monta a web e a API.
- [ ] Releia "Foco da revisão" e confirme o teste de cada linha passando.
- [ ] Diga ao dono que a migração `0002` roda sozinha no próximo `iniciar` (a API migra ao subir),
  e que o MariaDB dele recebe as seis tabelas e o CHECK novo nessa hora.
