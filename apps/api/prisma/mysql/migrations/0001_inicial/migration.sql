-- name_fold, original_name_fold e title_genres.name em utf8mb4_nopad_bin (o Prisma não expressa collation): comparação exata
-- e ordem por ponto de código, como o SQLite; com unicode_ci o filtro de gênero casaria 'ficcao' com 'Ficção'.
-- CreateTable
CREATE TABLE `titles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `kind` VARCHAR(191) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `original_name` VARCHAR(255) NULL,
    `original_name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NULL,
    `year` INTEGER NULL,
    `overview` TEXT NULL,
    `poster_path` TEXT NULL,
    `backdrop_path` TEXT NULL,
    `tmdb_id` INTEGER NULL,
    `tmdb_kind` VARCHAR(191) NULL,
    `runtime` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `titles_name_fold_idx`(`name_fold`),
    INDEX `titles_original_name_fold_idx`(`original_name_fold`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `title_genres` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `name` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,

    INDEX `title_genres_name_idx`(`name`),
    UNIQUE INDEX `title_genres_title_id_position_key`(`title_id`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `seasons` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `number` INTEGER NOT NULL,
    `name` TEXT NULL,
    `overview` TEXT NULL,
    `poster_path` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `seasons_title_id_number_key`(`title_id`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `episodes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `season_id` INTEGER NOT NULL,
    `number` INTEGER NOT NULL,
    `name` TEXT NULL,
    `overview` TEXT NULL,
    `still_path` TEXT NULL,
    `air_date` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `episodes_season_id_number_key`(`season_id`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `playables` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `episode_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `playables_title_id_episode_id_key`(`title_id`, `episode_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sources` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `playable_id` INTEGER NOT NULL,
    `role` VARCHAR(191) NOT NULL,
    `slot` VARCHAR(191) NULL,
    `path` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `size` BIGINT NOT NULL DEFAULT 0,
    `probe` JSON NULL,
    `duration` DOUBLE NULL,
    `video_codec` VARCHAR(191) NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `pix_fmt` VARCHAR(191) NULL,
    `hdr` INTEGER NOT NULL DEFAULT 0,
    `thumbs_vtt_path` TEXT NULL,
    `preview_path` TEXT NULL,
    `poster_path` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `sources_playable`(`playable_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `versions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `playable_id` INTEGER NOT NULL,
    `slot` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'off',
    `origin` VARCHAR(191) NULL,
    `source_id` INTEGER NULL,
    `codec` VARCHAR(191) NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `bitrate` INTEGER NULL,
    `peak_bitrate` INTEGER NULL,
    `hls_dir` TEXT NULL,
    `error` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `versions_playable_id_slot_key`(`playable_id`, `slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audio_tracks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `source_id` INTEGER NOT NULL,
    `stream_index` INTEGER NOT NULL,
    `language` VARCHAR(191) NOT NULL,
    `label` TEXT NULL,
    `codec` VARCHAR(191) NULL,
    `channels` INTEGER NULL,
    `is_original` INTEGER NOT NULL DEFAULT 0,
    `enabled` INTEGER NOT NULL DEFAULT 1,
    `is_default` INTEGER NOT NULL DEFAULT 0,
    `rendition_dir` TEXT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `audio_tracks_source`(`source_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `subtitle_tracks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `source_id` INTEGER NOT NULL,
    `stream_index` INTEGER NOT NULL,
    `language` VARCHAR(191) NOT NULL,
    `label` TEXT NULL,
    `format` VARCHAR(191) NULL,
    `forced` INTEGER NOT NULL DEFAULT 0,
    `enabled` INTEGER NOT NULL DEFAULT 1,
    `is_default` INTEGER NOT NULL DEFAULT 0,
    `supported` INTEGER NOT NULL DEFAULT 1,
    `vtt_path` TEXT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `subtitle_tracks_source`(`source_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jobs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `kind` VARCHAR(191) NOT NULL,
    `resource` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `progress` DOUBLE NOT NULL DEFAULT 0,
    `fps` DOUBLE NULL,
    `eta_seconds` DOUBLE NULL,
    `payload` JSON NULL,
    `error` TEXT NULL,
    `pid` INTEGER NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `started_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `target_type` VARCHAR(191) NULL,
    `target_id` INTEGER NULL,
    `playable_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `jobs_next`(`state`, `resource`, `priority` DESC, `id`),
    INDEX `jobs_playable`(`playable_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `activity` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `at` DATETIME(3) NOT NULL,
    `actor` VARCHAR(191) NOT NULL,
    `entity` VARCHAR(191) NOT NULL,
    `entity_id` INTEGER NULL,
    `action` VARCHAR(191) NOT NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `summary` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `activity_entity`(`entity`, `entity_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `incoming_files` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `path` VARCHAR(768) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `original_name` TEXT NOT NULL,
    `size` BIGINT NOT NULL DEFAULT 0,
    `suggested_kind` VARCHAR(191) NOT NULL DEFAULT 'movie',
    `suggestion` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `incoming_files_path_key`(`path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `title_genres` ADD CONSTRAINT `title_genres_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seasons` ADD CONSTRAINT `seasons_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `episodes` ADD CONSTRAINT `episodes_season_id_fkey` FOREIGN KEY (`season_id`) REFERENCES `seasons`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `playables` ADD CONSTRAINT `playables_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `playables` ADD CONSTRAINT `playables_episode_id_fkey` FOREIGN KEY (`episode_id`) REFERENCES `episodes`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sources` ADD CONSTRAINT `sources_playable_id_fkey` FOREIGN KEY (`playable_id`) REFERENCES `playables`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `versions` ADD CONSTRAINT `versions_playable_id_fkey` FOREIGN KEY (`playable_id`) REFERENCES `playables`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `versions` ADD CONSTRAINT `versions_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audio_tracks` ADD CONSTRAINT `audio_tracks_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_tracks` ADD CONSTRAINT `subtitle_tracks_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `jobs` ADD CONSTRAINT `jobs_playable_id_fkey` FOREIGN KEY (`playable_id`) REFERENCES `playables`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddCheck (à mão, regras de migrations/001_initial.sql que o Prisma não descreve). COLLATE utf8mb4_bin: a colação
-- padrão (utf8mb4_unicode_ci) ignora caixa e acento, e o CHECK aceitaria 'MOVIE', que o SQLite recusa
ALTER TABLE `titles`
    ADD CONSTRAINT `titles_kind_ck` CHECK (kind COLLATE utf8mb4_bin IN ('movie','series','anime','other')),
    ADD CONSTRAINT `titles_tmdb_kind_ck` CHECK (tmdb_kind COLLATE utf8mb4_bin IN ('movie','tv'));

ALTER TABLE `sources`
    ADD CONSTRAINT `sources_role_ck` CHECK (role COLLATE utf8mb4_bin IN ('original','custom')),
    ADD CONSTRAINT `sources_slot_ck` CHECK (slot COLLATE utf8mb4_bin IN ('2160p','1080p','720p','360p')),
    ADD CONSTRAINT `sources_role_slot_ck` CHECK ((role COLLATE utf8mb4_bin = 'original' AND slot IS NULL) OR (role COLLATE utf8mb4_bin = 'custom' AND slot IS NOT NULL));

ALTER TABLE `versions`
    ADD CONSTRAINT `versions_slot_ck` CHECK (slot COLLATE utf8mb4_bin IN ('original','2160p','1080p','720p','360p')),
    ADD CONSTRAINT `versions_state_ck` CHECK (state COLLATE utf8mb4_bin IN ('off','queued','processing','ready','failed')),
    ADD CONSTRAINT `versions_origin_ck` CHECK (origin COLLATE utf8mb4_bin IN ('passthrough','generated','custom'));

ALTER TABLE `audio_tracks`
    ADD CONSTRAINT `audio_tracks_state_ck` CHECK (state COLLATE utf8mb4_bin IN ('queued','processing','ready','failed','unsupported'));

ALTER TABLE `subtitle_tracks`
    ADD CONSTRAINT `subtitle_tracks_state_ck` CHECK (state COLLATE utf8mb4_bin IN ('queued','processing','ready','failed','unsupported'));

ALTER TABLE `jobs`
    ADD CONSTRAINT `jobs_kind_ck` CHECK (kind COLLATE utf8mb4_bin IN ('probe','video','audio','subtitle','thumbnails','preview')),
    ADD CONSTRAINT `jobs_resource_ck` CHECK (resource COLLATE utf8mb4_bin IN ('gpu','cpu','io')),
    ADD CONSTRAINT `jobs_state_ck` CHECK (state COLLATE utf8mb4_bin IN ('queued','running','done','failed','canceled')),
    ADD CONSTRAINT `jobs_progress_ck` CHECK (progress BETWEEN 0 AND 1),
    ADD CONSTRAINT `jobs_target_type_ck` CHECK (target_type COLLATE utf8mb4_bin IN ('source','version','audio_track','subtitle_track'));

ALTER TABLE `activity`
    ADD CONSTRAINT `activity_entity_ck` CHECK (entity COLLATE utf8mb4_bin IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room')),
    ADD CONSTRAINT `activity_action_ck` CHECK (action COLLATE utf8mb4_bin IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry'));

ALTER TABLE `incoming_files`
    ADD CONSTRAINT `incoming_files_suggested_kind_ck` CHECK (suggested_kind COLLATE utf8mb4_bin IN ('movie','series','anime','other'));

-- Únicos parciais (à mão): o MariaDB não tem índice com WHERE. A coluna gerada vale o dado quando a condição
-- vale e NULL fora dela; NULL é distinto em UNIQUE, então só as linhas da condição disputam o índice.
ALTER TABLE `playables`
    ADD COLUMN `movie_title_id` INTEGER AS (IF(`episode_id` IS NULL, `title_id`, NULL)) STORED,
    ADD UNIQUE INDEX `playables_movie`(`movie_title_id`);
ALTER TABLE `sources`
    ADD COLUMN `original_playable_id` INTEGER AS (IF(`role` = 'original', `playable_id`, NULL)) STORED,
    ADD COLUMN `custom_slot` VARCHAR(191) AS (IF(`role` = 'custom', `slot`, NULL)) STORED,
    ADD UNIQUE INDEX `sources_one_original`(`original_playable_id`),
    ADD UNIQUE INDEX `sources_one_custom_per_slot`(`playable_id`, `custom_slot`);

-- Gatilhos (à mão). O MySQL não tem BEFORE UPDATE OF coluna: o de update confere toda troca, o que dá no mesmo
-- para linhas que já passaram pela regra.
CREATE TRIGGER `versions_source_same_playable_ins` BEFORE INSERT ON `versions` FOR EACH ROW
IF NEW.source_id IS NOT NULL AND NOT (NEW.playable_id <=> (SELECT playable_id FROM sources WHERE id = NEW.source_id)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A fonte pertence a outro playable';
END IF;

CREATE TRIGGER `versions_source_same_playable_upd` BEFORE UPDATE ON `versions` FOR EACH ROW
IF NEW.source_id IS NOT NULL AND NOT (NEW.playable_id <=> (SELECT playable_id FROM sources WHERE id = NEW.source_id)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A fonte pertence a outro playable';
END IF;

-- Apagar uma fonte (custom) desliga a versão que dependia dela; sem isso sobraria hls_dir apontando para nada.
CREATE TRIGGER `sources_before_delete` BEFORE DELETE ON `sources` FOR EACH ROW
UPDATE versions SET state = 'off', origin = NULL, hls_dir = NULL, source_id = NULL WHERE source_id = OLD.id;
