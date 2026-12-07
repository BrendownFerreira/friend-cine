-- Organização do catálogo: categorias, gêneros em árvore, nomes por idioma e coleções aninhadas, com os dados de hoje
-- levados para o modelo novo. Escrita à mão (par da 0004 do MySQL). O SQL não tira acento: os nomes novos entram com
-- name_fold = LOWER(name), e o ajustarNomesDobrados (src/db/ajustar-nomes.ts) acerta com fold() depois do migrar.
PRAGMA foreign_keys=OFF;

-- (1) Tabelas novas
CREATE TABLE "categories" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "slug" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

CREATE TABLE "category_names" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "category_id" INTEGER NOT NULL,
    "lang" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    CONSTRAINT "category_names_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "category_names_category_id_lang_key" ON "category_names"("category_id", "lang");
CREATE UNIQUE INDEX "category_names_lang_name_fold_key" ON "category_names"("lang", "name_fold");

CREATE TABLE "title_categories" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "category_id" INTEGER NOT NULL,
    CONSTRAINT "title_categories_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "title_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "title_categories_title_id_category_id_key" ON "title_categories"("title_id", "category_id");

CREATE TABLE "genres" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "slug" TEXT,
    "parent_id" INTEGER,
    "category_id" INTEGER,
    "tmdb_genre_id" INTEGER,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "genres_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "genres" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "genres_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "genres_slug_key" ON "genres"("slug");
CREATE UNIQUE INDEX "genres_tmdb_genre_id_key" ON "genres"("tmdb_genre_id");

CREATE TABLE "genre_names" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "genre_id" INTEGER NOT NULL,
    "lang" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    CONSTRAINT "genre_names_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "genres" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "genre_names_genre_id_lang_key" ON "genre_names"("genre_id", "lang");
CREATE UNIQUE INDEX "genre_names_lang_name_fold_key" ON "genre_names"("lang", "name_fold");

CREATE TABLE "tag_names" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tag_id" INTEGER NOT NULL,
    "lang" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    CONSTRAINT "tag_names_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tag_names_tag_id_lang_key" ON "tag_names"("tag_id", "lang");
CREATE UNIQUE INDEX "tag_names_lang_name_fold_key" ON "tag_names"("lang", "name_fold");

CREATE TABLE "tag_tmdb_keywords" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tmdb_keyword_id" INTEGER NOT NULL,
    "tag_id" INTEGER NOT NULL,
    CONSTRAINT "tag_tmdb_keywords_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tag_tmdb_keywords_tmdb_keyword_id_key" ON "tag_tmdb_keywords"("tmdb_keyword_id");

CREATE TABLE "collection_names" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "collection_id" INTEGER NOT NULL,
    "lang" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    CONSTRAINT "collection_names_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "collection_names_collection_id_lang_key" ON "collection_names"("collection_id", "lang");
CREATE UNIQUE INDEX "collection_names_lang_name_fold_key" ON "collection_names"("lang", "name_fold");

-- de trabalho, apagada no fim
CREATE TABLE "_nome_antigo" ("name" TEXT NOT NULL, "genre_id" INTEGER, "category_id" INTEGER, "ordem" INTEGER NOT NULL);

-- (2) Semente (de packages/shared/src/rules/taxonomia.ts, ids na ordem das listas; name_fold já dobrado)
INSERT INTO categories (id, slug, position, created_at, updated_at) VALUES
    (1, 'anime', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (2, 'documentario', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (3, 'infantil', 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (4, 'reality', 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (5, 'talk-show', 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (6, 'novela', 5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (7, 'stand-up', 6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
INSERT INTO category_names (category_id, lang, name, name_fold) VALUES
    (1, 'pt-BR', 'Anime', 'anime'),
    (1, 'en', 'Anime', 'anime'),
    (2, 'pt-BR', 'Documentário', 'documentario'),
    (2, 'en', 'Documentary', 'documentary'),
    (3, 'pt-BR', 'Infantil', 'infantil'),
    (3, 'en', 'Kids', 'kids'),
    (4, 'pt-BR', 'Reality', 'reality'),
    (4, 'en', 'Reality', 'reality'),
    (5, 'pt-BR', 'Talk show', 'talk show'),
    (5, 'en', 'Talk show', 'talk show'),
    (6, 'pt-BR', 'Novela', 'novela'),
    (6, 'en', 'Soap', 'soap'),
    (7, 'pt-BR', 'Stand-up', 'stand-up'),
    (7, 'en', 'Stand-up comedy', 'stand-up comedy');
INSERT INTO genres (id, slug, parent_id, category_id, tmdb_genre_id, created_at, updated_at) VALUES
    (1, 'acao', NULL, NULL, 28, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (2, 'aventura', NULL, NULL, 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (3, 'animacao', NULL, NULL, 16, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (4, 'comedia', NULL, NULL, 35, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (5, 'crime', NULL, NULL, 80, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (6, 'drama', NULL, NULL, 18, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (7, 'familia', NULL, NULL, 10751, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (8, 'fantasia', NULL, NULL, 14, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (9, 'historia', NULL, NULL, 36, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (10, 'terror', NULL, NULL, 27, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (11, 'musica', NULL, NULL, 10402, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (12, 'misterio', NULL, NULL, 9648, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (13, 'romance', NULL, NULL, 10749, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (14, 'ficcao-cientifica', NULL, NULL, 878, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (15, 'thriller', NULL, NULL, 53, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (16, 'guerra', NULL, NULL, 10752, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (17, 'faroeste', NULL, NULL, 37, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (18, 'politica', NULL, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (19, 'isekai', 8, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (20, 'mecha', 14, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (21, 'shounen', NULL, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (22, 'shoujo', NULL, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (23, 'seinen', NULL, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (24, 'slice-of-life', NULL, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (25, 'mahou-shoujo', 8, 1, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (26, 'natureza', NULL, 2, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (27, 'true-crime', 5, 2, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (28, 'biografia', NULL, 2, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (29, 'esporte', NULL, 2, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
INSERT INTO genre_names (genre_id, lang, name, name_fold) VALUES
    (1, 'pt-BR', 'Ação', 'acao'),
    (1, 'en', 'Action', 'action'),
    (2, 'pt-BR', 'Aventura', 'aventura'),
    (2, 'en', 'Adventure', 'adventure'),
    (3, 'pt-BR', 'Animação', 'animacao'),
    (3, 'en', 'Animation', 'animation'),
    (4, 'pt-BR', 'Comédia', 'comedia'),
    (4, 'en', 'Comedy', 'comedy'),
    (5, 'pt-BR', 'Crime', 'crime'),
    (5, 'en', 'Crime', 'crime'),
    (6, 'pt-BR', 'Drama', 'drama'),
    (6, 'en', 'Drama', 'drama'),
    (7, 'pt-BR', 'Família', 'familia'),
    (7, 'en', 'Family', 'family'),
    (8, 'pt-BR', 'Fantasia', 'fantasia'),
    (8, 'en', 'Fantasy', 'fantasy'),
    (9, 'pt-BR', 'História', 'historia'),
    (9, 'en', 'History', 'history'),
    (10, 'pt-BR', 'Terror', 'terror'),
    (10, 'en', 'Horror', 'horror'),
    (11, 'pt-BR', 'Música', 'musica'),
    (11, 'en', 'Music', 'music'),
    (12, 'pt-BR', 'Mistério', 'misterio'),
    (12, 'en', 'Mystery', 'mystery'),
    (13, 'pt-BR', 'Romance', 'romance'),
    (13, 'en', 'Romance', 'romance'),
    (14, 'pt-BR', 'Ficção científica', 'ficcao cientifica'),
    (14, 'en', 'Science Fiction', 'science fiction'),
    (15, 'pt-BR', 'Thriller', 'thriller'),
    (15, 'en', 'Thriller', 'thriller'),
    (16, 'pt-BR', 'Guerra', 'guerra'),
    (16, 'en', 'War', 'war'),
    (17, 'pt-BR', 'Faroeste', 'faroeste'),
    (17, 'en', 'Western', 'western'),
    (18, 'pt-BR', 'Política', 'politica'),
    (18, 'en', 'Politics', 'politics'),
    (19, 'pt-BR', 'Isekai', 'isekai'),
    (19, 'en', 'Isekai', 'isekai'),
    (20, 'pt-BR', 'Mecha', 'mecha'),
    (20, 'en', 'Mecha', 'mecha'),
    (21, 'pt-BR', 'Shounen', 'shounen'),
    (21, 'en', 'Shounen', 'shounen'),
    (22, 'pt-BR', 'Shoujo', 'shoujo'),
    (22, 'en', 'Shoujo', 'shoujo'),
    (23, 'pt-BR', 'Seinen', 'seinen'),
    (23, 'en', 'Seinen', 'seinen'),
    (24, 'pt-BR', 'Slice of life', 'slice of life'),
    (24, 'en', 'Slice of life', 'slice of life'),
    (25, 'pt-BR', 'Mahou shoujo', 'mahou shoujo'),
    (25, 'en', 'Mahou shoujo', 'mahou shoujo'),
    (26, 'pt-BR', 'Natureza', 'natureza'),
    (26, 'en', 'Nature', 'nature'),
    (27, 'pt-BR', 'True crime', 'true crime'),
    (27, 'en', 'True crime', 'true crime'),
    (28, 'pt-BR', 'Biografia', 'biografia'),
    (28, 'en', 'Biography', 'biography'),
    (29, 'pt-BR', 'Esporte', 'esporte'),
    (29, 'en', 'Sports', 'sports');

-- nomes antigos de title_genres com destino fixo (NOME_DE_GENERO_ANTIGO): uma linha por gênero ou categoria; sem destino, uma linha vazia
INSERT INTO _nome_antigo (name, genre_id, category_id, ordem) VALUES
    ('Action & Adventure', 1, NULL, 0),
    ('Action & Adventure', 2, NULL, 1),
    ('Sci-Fi & Fantasy', 14, NULL, 0),
    ('Sci-Fi & Fantasy', 8, NULL, 1),
    ('War & Politics', 16, NULL, 0),
    ('War & Politics', 18, NULL, 1),
    ('Kids', NULL, 3, 0),
    ('Reality', NULL, 4, 0),
    ('Talk', NULL, 5, 0),
    ('Soap', NULL, 6, 0),
    ('News', NULL, NULL, 0),
    ('Documentário', NULL, 2, 0),
    ('Documentary', NULL, 2, 0),
    ('Cinema TV', NULL, NULL, 0),
    ('TV Movie', NULL, NULL, 0);

-- (3) Formato: anime vira série com a categoria Anime; os nomes antigos que são categoria viram a categoria
INSERT INTO title_categories (title_id, category_id)
    SELECT id, 1 FROM titles WHERE kind = 'anime'
    UNION
    SELECT tg.title_id, n.category_id FROM title_genres tg JOIN _nome_antigo n ON n.name = tg.name WHERE n.category_id IS NOT NULL;
UPDATE titles SET kind = 'series' WHERE kind = 'anime';
UPDATE incoming_files SET suggested_kind = 'series' WHERE suggested_kind = 'anime';

-- (4) Cada nome antigo de gênero → gênero(s) do catálogo (ordem: a de um nome duplo, "Action & Adventure" = Ação, Aventura)
CREATE TABLE "_genero_antigo" ("name" TEXT NOT NULL, "genre_id" INTEGER NOT NULL, "ordem" INTEGER NOT NULL, "novo" INTEGER NOT NULL DEFAULT 0);
-- nome da semente: igual a um nome pt-BR ou en, igual sem caixa ("Ficção Científica"; o LOWER do SQLite só baixa ASCII),
-- ou com LOWER igual ao dobrado de um deles
INSERT INTO _genero_antigo (name, genre_id, ordem)
    SELECT DISTINCT v.name, gn.genre_id, 0 FROM (SELECT DISTINCT name FROM title_genres) v
    JOIN genre_names gn ON gn.name = v.name OR LOWER(gn.name) = LOWER(v.name) OR gn.name_fold = LOWER(v.name)
    WHERE v.name NOT IN (SELECT name FROM _nome_antigo);
INSERT INTO _genero_antigo (name, genre_id, ordem)
    SELECT name, genre_id, ordem FROM _nome_antigo WHERE genre_id IS NOT NULL AND name IN (SELECT name FROM title_genres);
-- o resto vira um gênero novo sem slug, um por LOWER(name) (o único de genre_names não aceita dois dobrados iguais)
INSERT INTO _genero_antigo (name, genre_id, ordem, novo)
    SELECT v.name, (SELECT MAX(id) FROM genres) + DENSE_RANK() OVER (ORDER BY LOWER(v.name)), 0, 1
    FROM (SELECT DISTINCT name FROM title_genres) v
    WHERE v.name NOT IN (SELECT name FROM _genero_antigo) AND v.name NOT IN (SELECT name FROM _nome_antigo);
INSERT INTO genres (id, slug, parent_id, category_id, tmdb_genre_id, created_at, updated_at)
    SELECT DISTINCT genre_id, NULL, NULL, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM _genero_antigo WHERE novo = 1;
INSERT INTO genre_names (genre_id, lang, name, name_fold)
    SELECT genre_id, 'pt-BR', MIN(name), LOWER(MIN(name)) FROM _genero_antigo WHERE novo = 1 GROUP BY genre_id;

-- (5) title_genres refeita por genre_id, na ordem antiga, sem repetir o par
CREATE TABLE "title_genres_novo" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "genre_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "title_genres_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "title_genres_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "genres" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO title_genres_novo (title_id, genre_id, position)
    SELECT title_id, genre_id, ROW_NUMBER() OVER (PARTITION BY title_id ORDER BY MIN(chave)) - 1
    FROM (SELECT tg.title_id, a.genre_id, tg.position * 100 + a.ordem AS chave FROM title_genres tg JOIN _genero_antigo a ON a.name = tg.name) x
    GROUP BY title_id, genre_id;
DROP TABLE "title_genres";
ALTER TABLE "title_genres_novo" RENAME TO "title_genres";
CREATE UNIQUE INDEX "title_genres_title_id_position_key" ON "title_genres"("title_id", "position");
CREATE UNIQUE INDEX "title_genres_title_id_genre_id_key" ON "title_genres"("title_id", "genre_id");
CREATE INDEX "title_genres_genre_id_idx" ON "title_genres"("genre_id");

-- (6) Tags: nome en quando é o texto de uma palavra-chave do TMDB, senão pt-BR; cada palavra-chave vira ligação
INSERT INTO tag_names (tag_id, lang, name, name_fold)
    SELECT t.id, CASE WHEN EXISTS (SELECT 1 FROM tmdb_keyword_names k WHERE k.name = t.name) THEN 'en' ELSE 'pt-BR' END, t.name, t.name_fold FROM tags t;
INSERT INTO tag_tmdb_keywords (tmdb_keyword_id, tag_id)
    SELECT k.tmdb_keyword_id, t.id FROM tmdb_keyword_names k JOIN tags t ON t.name = k.name;
-- grafia diferente: o tags.ts antigo achava a tag pelo dobrado, então a palavra-chave é da tag de mesmo name_fold
-- (shortcut: LOWER não tira acento; palavra-chave acentuada cuja tag só casa pelo fold() vira tag nova)
INSERT INTO tag_tmdb_keywords (tmdb_keyword_id, tag_id)
    SELECT k.tmdb_keyword_id, t.id FROM tmdb_keyword_names k JOIN tags t ON t.name_fold = LOWER(k.name)
    WHERE k.tmdb_keyword_id NOT IN (SELECT tmdb_keyword_id FROM tag_tmdb_keywords);
DROP INDEX "tags_name_fold_key";
ALTER TABLE "tags" DROP COLUMN "name";
ALTER TABLE "tags" DROP COLUMN "name_fold";
-- palavra-chave sem tag vira tag (sem título) com o nome en, uma por LOWER(name)
CREATE TABLE "_tag_nova" ("name" TEXT NOT NULL, "tag_id" INTEGER NOT NULL);
INSERT INTO _tag_nova (name, tag_id)
    SELECT k.name, (SELECT COALESCE(MAX(id), 0) FROM tags) + DENSE_RANK() OVER (ORDER BY LOWER(k.name))
    FROM tmdb_keyword_names k
    WHERE k.tmdb_keyword_id NOT IN (SELECT tmdb_keyword_id FROM tag_tmdb_keywords);
INSERT INTO tags (id, created_at) SELECT DISTINCT tag_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM _tag_nova;
INSERT INTO tag_names (tag_id, lang, name, name_fold) SELECT tag_id, 'en', MIN(name), LOWER(MIN(name)) FROM _tag_nova GROUP BY tag_id;
INSERT INTO tag_tmdb_keywords (tmdb_keyword_id, tag_id)
    SELECT k.tmdb_keyword_id, tn.tag_id FROM tmdb_keyword_names k JOIN tag_names tn ON tn.lang = 'en' AND tn.name_fold = LOWER(k.name)
    WHERE k.tmdb_keyword_id NOT IN (SELECT tmdb_keyword_id FROM tag_tmdb_keywords);

-- (7) Coleções: o nome vira o nome pt-BR; tipo franquia; o item passa a ser um título ou uma coleção filha, com papel
INSERT INTO collection_names (collection_id, lang, name, name_fold) SELECT id, 'pt-BR', name, name_fold FROM collections;
DROP INDEX "collections_name_fold_key";
ALTER TABLE "collections" DROP COLUMN "name";
ALTER TABLE "collections" DROP COLUMN "name_fold";
ALTER TABLE "collections" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'franchise'
    CONSTRAINT "collections_kind_ck" CHECK (kind IN ('universe','franchise','saga','theme','studio'));

CREATE TABLE "collection_items_novo" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "collection_id" INTEGER NOT NULL,
    "title_id" INTEGER,
    "child_collection_id" INTEGER,
    "position" INTEGER NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'main',
    CONSTRAINT "collection_items_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collection_items_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT "collection_items_child_collection_id_fkey" FOREIGN KEY ("child_collection_id") REFERENCES "collections" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT "collection_items_one_ck" CHECK ((title_id IS NULL) <> (child_collection_id IS NULL)),
    CONSTRAINT "collection_items_role_ck" CHECK (role IN ('main','prequel','sequel','spinoff','special','crossover','related'))
);
INSERT INTO "collection_items_novo" ("id", "collection_id", "title_id", "position")
    SELECT "id", "collection_id", "title_id", "position" FROM "collection_items";
-- o INSERT acima baixa a sequência para max(id): devolve a antiga, para o id de um item apagado não ser reusado
UPDATE "sqlite_sequence" SET "seq" = COALESCE((SELECT "seq" FROM "sqlite_sequence" WHERE "name" = 'collection_items'), "seq") WHERE "name" = 'collection_items_novo';
DROP TABLE "collection_items";
ALTER TABLE "collection_items_novo" RENAME TO "collection_items";
CREATE UNIQUE INDEX "collection_items_collection_id_title_id_key" ON "collection_items"("collection_id", "title_id");
CREATE UNIQUE INDEX "collection_items_collection_id_child_collection_id_key" ON "collection_items"("collection_id", "child_collection_id");

-- activity recriada: o SQLite não altera CHECK; a lista de entity ganha 'category', 'genre' e 'tag'
CREATE TABLE "activity_novo" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "at" DATETIME NOT NULL,
    "actor" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" INTEGER,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "summary" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "activity_entity_ck" CHECK (entity IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection','category','genre','tag')),
    CONSTRAINT "activity_action_ck" CHECK (action IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry'))
);
INSERT INTO "activity_novo" ("id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "created_at", "updated_at")
    SELECT "id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "created_at", "updated_at" FROM "activity";
UPDATE "sqlite_sequence" SET "seq" = COALESCE((SELECT "seq" FROM "sqlite_sequence" WHERE "name" = 'activity'), "seq") WHERE "name" = 'activity_novo';
DROP TABLE "activity";
ALTER TABLE "activity_novo" RENAME TO "activity";
CREATE INDEX "activity_entity" ON "activity"("entity", "entity_id");

-- (8) Sai o que foi levado
DROP TABLE "tmdb_keyword_names";
DROP TABLE "_nome_antigo";
DROP TABLE "_genero_antigo";
DROP TABLE "_tag_nova";

PRAGMA foreign_keys=ON;
