-- Torrent na Entrada: o torrent, os arquivos dele e as legendas que chegam soltas.
-- loose_subtitles.path em utf8mb4_nopad_bin, como incoming_files.path: comparação exata, sem ignorar caixa.
-- CreateTable
CREATE TABLE `torrents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `info_hash` VARCHAR(64) NOT NULL,
    `name` TEXT NOT NULL,
    `origin` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'metadata',
    `total_size` BIGINT NOT NULL DEFAULT 0,
    `chosen_size` BIGINT NOT NULL DEFAULT 0,
    `downloaded` BIGINT NOT NULL DEFAULT 0,
    `error` TEXT NULL,
    `added_by` VARCHAR(191) NOT NULL,
    `dismissed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `torrents_info_hash`(`info_hash`),
    INDEX `torrents_state`(`state`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `torrent_files` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `torrent_id` INTEGER NOT NULL,
    `file_index` INTEGER NOT NULL,
    `path` TEXT NOT NULL,
    `size` BIGINT NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `chosen` INTEGER NOT NULL DEFAULT 0,
    `locked_reason` TEXT NULL,
    `incoming_id` INTEGER NULL,
    `used_in` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL,

    INDEX `torrent_files_incoming_id`(`incoming_id`),
    UNIQUE INDEX `torrent_files_torrent_id_file_index_key`(`torrent_id`, `file_index`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `loose_subtitles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `torrent_id` INTEGER NULL,
    `path` VARCHAR(768) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `original_name` TEXT NOT NULL,
    `language` VARCHAR(16) NOT NULL,
    `size` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    INDEX `loose_subtitles_torrent_id`(`torrent_id`),
    UNIQUE INDEX `loose_subtitles_path_key`(`path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Listas fechadas, como jobs_state_ck
ALTER TABLE `torrents`
    ADD CONSTRAINT `torrents_state_ck` CHECK (state COLLATE utf8mb4_bin IN ('metadata','choosing','queued','downloading','paused','delivering','done','failed','canceled')),
    ADD CONSTRAINT `torrents_origin_ck` CHECK (origin COLLATE utf8mb4_bin IN ('magnet','file'));
ALTER TABLE `torrent_files` ADD CONSTRAINT `torrent_files_kind_ck` CHECK (kind COLLATE utf8mb4_bin IN ('video','subtitle','other'));

-- activity passa a aceitar 'torrent' (entity) e 'download' (action)
ALTER TABLE `activity`
    DROP CONSTRAINT `activity_entity_ck`,
    ADD CONSTRAINT `activity_entity_ck` CHECK (entity COLLATE utf8mb4_bin IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection','category','genre','tag','torrent')),
    DROP CONSTRAINT `activity_action_ck`,
    ADD CONSTRAINT `activity_action_ck` CHECK (action COLLATE utf8mb4_bin IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry','download'));

-- AddForeignKey
ALTER TABLE `torrent_files` ADD CONSTRAINT `torrent_files_torrent_id_fkey` FOREIGN KEY (`torrent_id`) REFERENCES `torrents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `torrent_files` ADD CONSTRAINT `torrent_files_incoming_id_fkey` FOREIGN KEY (`incoming_id`) REFERENCES `incoming_files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `loose_subtitles` ADD CONSTRAINT `loose_subtitles_torrent_id_fkey` FOREIGN KEY (`torrent_id`) REFERENCES `torrents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
