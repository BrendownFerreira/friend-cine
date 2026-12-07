-- Organização do catálogo: categorias, gêneros em árvore, nomes por idioma e coleções aninhadas, com os dados de hoje
-- levados para o modelo novo. Escrita à mão (par da 0004 do SQLite). name_fold das tabelas de nomes em
-- utf8mb4_nopad_bin, como titles.name_fold. O SQL não tira acento: os nomes novos entram com name_fold = LOWER(name), e
-- o ajustarNomesDobrados (src/db/ajustar-nomes.ts) acerta com fold() depois do migrar. As comparações de nome com nome
-- levam COLLATE binário: a colação padrão (utf8mb4_unicode_ci) ignora caixa e acento.

-- (1) Tabelas novas
CREATE TABLE `categories` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `slug` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `categories_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `category_names` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `category_id` INTEGER NOT NULL,
    `lang` VARCHAR(16) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,

    UNIQUE INDEX `category_names_category_id_lang_key`(`category_id`, `lang`),
    UNIQUE INDEX `category_names_lang_name_fold_key`(`lang`, `name_fold`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `title_categories` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `category_id` INTEGER NOT NULL,

    UNIQUE INDEX `title_categories_title_id_category_id_key`(`title_id`, `category_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `genres` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `slug` VARCHAR(191) NULL,
    `parent_id` INTEGER NULL,
    `category_id` INTEGER NULL,
    `tmdb_genre_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `genres_slug_key`(`slug`),
    UNIQUE INDEX `genres_tmdb_genre_id_key`(`tmdb_genre_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `genre_names` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `genre_id` INTEGER NOT NULL,
    `lang` VARCHAR(16) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,

    UNIQUE INDEX `genre_names_genre_id_lang_key`(`genre_id`, `lang`),
    UNIQUE INDEX `genre_names_lang_name_fold_key`(`lang`, `name_fold`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `tag_names` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tag_id` INTEGER NOT NULL,
    `lang` VARCHAR(16) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,

    UNIQUE INDEX `tag_names_tag_id_lang_key`(`tag_id`, `lang`),
    UNIQUE INDEX `tag_names_lang_name_fold_key`(`lang`, `name_fold`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `tag_tmdb_keywords` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tmdb_keyword_id` INTEGER NOT NULL,
    `tag_id` INTEGER NOT NULL,

    UNIQUE INDEX `tag_tmdb_keywords_tmdb_keyword_id_key`(`tmdb_keyword_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `collection_names` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `collection_id` INTEGER NOT NULL,
    `lang` VARCHAR(16) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,

    UNIQUE INDEX `collection_names_collection_id_lang_key`(`collection_id`, `lang`),
    UNIQUE INDEX `collection_names_lang_name_fold_key`(`lang`, `name_fold`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `category_names` ADD CONSTRAINT `category_names_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `title_categories` ADD CONSTRAINT `title_categories_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `title_categories` ADD CONSTRAINT `title_categories_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `genres` ADD CONSTRAINT `genres_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `genres`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `genres` ADD CONSTRAINT `genres_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `genre_names` ADD CONSTRAINT `genre_names_genre_id_fkey` FOREIGN KEY (`genre_id`) REFERENCES `genres`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `tag_names` ADD CONSTRAINT `tag_names_tag_id_fkey` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `tag_tmdb_keywords` ADD CONSTRAINT `tag_tmdb_keywords_tag_id_fkey` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `collection_names` ADD CONSTRAINT `collection_names_collection_id_fkey` FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- de trabalho, apagada no fim; name na colação de title_genres.name
CREATE TABLE `_nome_antigo` (
    `name` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `genre_id` INTEGER NULL,
    `category_id` INTEGER NULL,
    `ordem` INTEGER NOT NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- (2) Semente (de packages/shared/src/rules/taxonomia.ts, ids na ordem das listas; name_fold já dobrado)
INSERT INTO categories (id, slug, position, created_at, updated_at) VALUES
    (1, 'anime', 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (2, 'documentario', 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (3, 'infantil', 2, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (4, 'reality', 3, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (5, 'talk-show', 4, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (6, 'novela', 5, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (7, 'stand-up', 6, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3));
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
    (1, 'acao', NULL, NULL, 28, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (2, 'aventura', NULL, NULL, 12, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (3, 'animacao', NULL, NULL, 16, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (4, 'comedia', NULL, NULL, 35, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (5, 'crime', NULL, NULL, 80, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (6, 'drama', NULL, NULL, 18, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (7, 'familia', NULL, NULL, 10751, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (8, 'fantasia', NULL, NULL, 14, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (9, 'historia', NULL, NULL, 36, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (10, 'terror', NULL, NULL, 27, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (11, 'musica', NULL, NULL, 10402, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (12, 'misterio', NULL, NULL, 9648, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (13, 'romance', NULL, NULL, 10749, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (14, 'ficcao-cientifica', NULL, NULL, 878, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (15, 'thriller', NULL, NULL, 53, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (16, 'guerra', NULL, NULL, 10752, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (17, 'faroeste', NULL, NULL, 37, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (18, 'politica', NULL, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (19, 'isekai', 8, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (20, 'mecha', 14, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (21, 'shounen', NULL, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (22, 'shoujo', NULL, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (23, 'seinen', NULL, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (24, 'slice-of-life', NULL, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (25, 'mahou-shoujo', 8, 1, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (26, 'natureza', NULL, 2, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (27, 'true-crime', 5, 2, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (28, 'biografia', NULL, 2, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
    (29, 'esporte', NULL, 2, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3));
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
CREATE TABLE `_genero_antigo` (
    `name` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `genre_id` INTEGER NOT NULL,
    `ordem` INTEGER NOT NULL,
    `novo` INTEGER NOT NULL DEFAULT 0
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- nome da semente: igual a um nome pt-BR ou en, igual sem caixa ("Ficção Científica"), ou com LOWER igual ao dobrado de um deles
INSERT INTO _genero_antigo (name, genre_id, ordem)
    SELECT DISTINCT v.name, gn.genre_id, 0 FROM (SELECT DISTINCT name FROM title_genres) v
    JOIN genre_names gn ON gn.name COLLATE utf8mb4_nopad_bin = v.name OR LOWER(gn.name) COLLATE utf8mb4_nopad_bin = LOWER(v.name)
        OR gn.name_fold = LOWER(v.name)
    WHERE v.name NOT IN (SELECT name FROM _nome_antigo);
INSERT INTO _genero_antigo (name, genre_id, ordem)
    SELECT name, genre_id, ordem FROM _nome_antigo WHERE genre_id IS NOT NULL AND name IN (SELECT name FROM title_genres);
-- o resto vira um gênero novo sem slug, um por LOWER(name) (o único de genre_names não aceita dois dobrados iguais)
INSERT INTO _genero_antigo (name, genre_id, ordem, novo)
    SELECT v.name, (SELECT MAX(id) FROM genres) + DENSE_RANK() OVER (ORDER BY LOWER(v.name)), 0, 1
    FROM (SELECT DISTINCT name FROM title_genres) v
    WHERE v.name NOT IN (SELECT name FROM _genero_antigo) AND v.name NOT IN (SELECT name FROM _nome_antigo);
INSERT INTO genres (id, slug, parent_id, category_id, tmdb_genre_id, created_at, updated_at)
    SELECT DISTINCT genre_id, NULL, NULL, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) FROM _genero_antigo WHERE novo = 1;
INSERT INTO genre_names (genre_id, lang, name, name_fold)
    SELECT genre_id, 'pt-BR', MIN(name), LOWER(MIN(name)) FROM _genero_antigo WHERE novo = 1 GROUP BY genre_id;

-- (5) title_genres refeita por genre_id, na ordem antiga, sem repetir o par. O MariaDB grava cada comando na hora:
-- o que pode falhar pelo nome de um índice vem antes do DELETE, e _title_genres_velho segue sendo a fonte dos dados
CREATE TABLE `_title_genres_velho` AS SELECT title_id, position, name FROM title_genres;
ALTER TABLE `title_genres`
    DROP INDEX `title_genres_name_idx`,
    DROP COLUMN `name`,
    ADD COLUMN `genre_id` INTEGER NOT NULL AFTER `title_id`,
    ADD INDEX `title_genres_genre_id_idx`(`genre_id`);
DELETE FROM title_genres;
-- o único e a chave estrangeira só depois de esvaziar: as linhas antigas ficaram com genre_id 0
ALTER TABLE `title_genres` ADD UNIQUE INDEX `title_genres_title_id_genre_id_key`(`title_id`, `genre_id`);
ALTER TABLE `title_genres` ADD CONSTRAINT `title_genres_genre_id_fkey` FOREIGN KEY (`genre_id`) REFERENCES `genres`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
INSERT INTO title_genres (title_id, genre_id, position)
    SELECT title_id, genre_id, ROW_NUMBER() OVER (PARTITION BY title_id ORDER BY MIN(chave)) - 1
    FROM (SELECT tg.title_id, a.genre_id, tg.position * 100 + a.ordem AS chave FROM _title_genres_velho tg JOIN _genero_antigo a ON a.name = tg.name) x
    GROUP BY title_id, genre_id;

-- (6) Tags: nome en quando é o texto de uma palavra-chave do TMDB, senão pt-BR; cada palavra-chave vira ligação
INSERT INTO tag_names (tag_id, lang, name, name_fold)
    SELECT t.id, CASE WHEN EXISTS (SELECT 1 FROM tmdb_keyword_names k WHERE k.name COLLATE utf8mb4_nopad_bin = t.name) THEN 'en' ELSE 'pt-BR' END, t.name, t.name_fold FROM tags t;
INSERT INTO tag_tmdb_keywords (tmdb_keyword_id, tag_id)
    SELECT k.tmdb_keyword_id, t.id FROM tmdb_keyword_names k JOIN tags t ON t.name COLLATE utf8mb4_nopad_bin = k.name;
-- grafia diferente: o tags.ts antigo achava a tag pelo dobrado, então a palavra-chave é da tag de mesmo name_fold
-- (shortcut: LOWER não tira acento; palavra-chave acentuada cuja tag só casa pelo fold() vira tag nova)
INSERT INTO tag_tmdb_keywords (tmdb_keyword_id, tag_id)
    SELECT k.tmdb_keyword_id, t.id FROM tmdb_keyword_names k JOIN tags t ON t.name_fold = LOWER(k.name) COLLATE utf8mb4_nopad_bin
    WHERE k.tmdb_keyword_id NOT IN (SELECT tmdb_keyword_id FROM tag_tmdb_keywords);
ALTER TABLE `tags` DROP INDEX `tags_name_fold_key`, DROP COLUMN `name`, DROP COLUMN `name_fold`;
-- palavra-chave sem tag vira tag (sem título) com o nome en, uma por LOWER(name)
CREATE TABLE `_tag_nova` (
    `name` VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `tag_id` INTEGER NOT NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT INTO _tag_nova (name, tag_id)
    SELECT k.name, (SELECT COALESCE(MAX(id), 0) FROM tags) + DENSE_RANK() OVER (ORDER BY LOWER(k.name) COLLATE utf8mb4_nopad_bin)
    FROM tmdb_keyword_names k
    WHERE k.tmdb_keyword_id NOT IN (SELECT tmdb_keyword_id FROM tag_tmdb_keywords);
INSERT INTO tags (id, created_at) SELECT DISTINCT tag_id, UTC_TIMESTAMP(3) FROM _tag_nova;
INSERT INTO tag_names (tag_id, lang, name, name_fold) SELECT tag_id, 'en', MIN(name), LOWER(MIN(name)) FROM _tag_nova GROUP BY tag_id;
INSERT INTO tag_tmdb_keywords (tmdb_keyword_id, tag_id)
    SELECT k.tmdb_keyword_id, tn.tag_id FROM tmdb_keyword_names k JOIN tag_names tn ON tn.lang = 'en' AND tn.name_fold = LOWER(k.name) COLLATE utf8mb4_nopad_bin
    WHERE k.tmdb_keyword_id NOT IN (SELECT tmdb_keyword_id FROM tag_tmdb_keywords);

-- (7) Coleções: o nome vira o nome pt-BR; tipo franquia; o item passa a ser um título ou uma coleção filha, com papel
INSERT INTO collection_names (collection_id, lang, name, name_fold) SELECT id, 'pt-BR', name, name_fold FROM collections;
ALTER TABLE `collections`
    DROP INDEX `collections_name_fold_key`,
    DROP COLUMN `name`,
    DROP COLUMN `name_fold`,
    ADD COLUMN `kind` VARCHAR(191) NOT NULL DEFAULT 'franchise' AFTER `id`,
    ADD CONSTRAINT `collections_kind_ck` CHECK (kind COLLATE utf8mb4_bin IN ('universe','franchise','saga','theme','studio'));

ALTER TABLE `collection_items` DROP FOREIGN KEY `collection_items_title_id_fkey`;
ALTER TABLE `collection_items`
    MODIFY `title_id` INTEGER NULL,
    ADD COLUMN `child_collection_id` INTEGER NULL AFTER `title_id`,
    ADD COLUMN `role` VARCHAR(191) NOT NULL DEFAULT 'main',
    ADD UNIQUE INDEX `collection_items_collection_id_child_collection_id_key`(`collection_id`, `child_collection_id`),
    ADD CONSTRAINT `collection_items_one_ck` CHECK ((title_id IS NULL) <> (child_collection_id IS NULL)),
    ADD CONSTRAINT `collection_items_role_ck` CHECK (role COLLATE utf8mb4_bin IN ('main','prequel','sequel','spinoff','special','crossover','related'));
ALTER TABLE `collection_items` ADD CONSTRAINT `collection_items_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `collection_items` ADD CONSTRAINT `collection_items_child_collection_id_fkey` FOREIGN KEY (`child_collection_id`) REFERENCES `collections`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- activity.entity passa a aceitar 'category', 'genre' e 'tag'
ALTER TABLE `activity`
    DROP CONSTRAINT `activity_entity_ck`,
    ADD CONSTRAINT `activity_entity_ck` CHECK (entity COLLATE utf8mb4_bin IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection','category','genre','tag'));

-- (8) Sai o que foi levado
DROP TABLE `tmdb_keyword_names`;
DROP TABLE `_nome_antigo`;
DROP TABLE `_genero_antigo`;
DROP TABLE `_tag_nova`;
DROP TABLE `_title_genres_velho`;
