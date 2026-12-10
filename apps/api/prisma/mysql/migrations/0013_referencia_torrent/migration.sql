-- Referência de torrent por arquivo de origem: de onde o original pode ser obtido de novo. Escrita à mão (par da 0013 do SQLite).
-- torrent_refs guarda um torrent por código (o link completo, com rastreadores); source_torrents liga cada origem ao arquivo dela
-- dentro do torrent. torrents.magnet guarda o link do download, para a referência nascer no classificar.
ALTER TABLE `torrents` ADD COLUMN `magnet` TEXT NULL;

-- CreateTable
CREATE TABLE `torrent_refs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `info_hash` VARCHAR(64) NOT NULL,
    `name` TEXT NOT NULL,
    `magnet` TEXT NOT NULL,
    `origin` VARCHAR(191) NOT NULL,
    `created_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `torrent_refs_info_hash_key`(`info_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `source_torrents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `source_id` INTEGER NOT NULL,
    `ref_id` INTEGER NOT NULL,
    `file_index` INTEGER NOT NULL,
    `file_path` TEXT NOT NULL,
    `file_size` BIGINT NOT NULL,
    `verified` INTEGER NOT NULL DEFAULT 0,
    `created_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `source_torrents_source_id_key`(`source_id`),
    INDEX `source_torrents_ref_id`(`ref_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Listas fechadas, como torrents_origin_ck
ALTER TABLE `torrent_refs`
    ADD CONSTRAINT `torrent_refs_origin_ck` CHECK (origin COLLATE utf8mb4_bin IN ('magnet','file','manual','recovered'));
ALTER TABLE `source_torrents`
    ADD CONSTRAINT `source_torrents_verified_ck` CHECK (verified IN (0, 1)),
    ADD CONSTRAINT `source_torrents_file_ck` CHECK (file_index >= 0 AND file_size >= 0);

-- AddForeignKey
ALTER TABLE `source_torrents` ADD CONSTRAINT `source_torrents_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `source_torrents` ADD CONSTRAINT `source_torrents_ref_id_fkey` FOREIGN KEY (`ref_id`) REFERENCES `torrent_refs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
