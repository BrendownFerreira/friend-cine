-- name_fold de tags e collections em utf8mb4_nopad_bin, como titles.name_fold: comparação exata, sem ignorar caixa.
-- CreateTable
CREATE TABLE `tags` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `name_fold` VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `tags_name_fold_key`(`name_fold`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `title_tags` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `tag_id` INTEGER NOT NULL,

    UNIQUE INDEX `title_tags_title_id_tag_id_key`(`title_id`, `tag_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tmdb_keyword_names` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tmdb_keyword_id` INTEGER NOT NULL,
    `name` VARCHAR(100) NOT NULL,

    UNIQUE INDEX `tmdb_keyword_names_tmdb_keyword_id_key`(`tmdb_keyword_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collections` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(255) NOT NULL,
    `name_fold` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL,
    `tmdb_collection_id` INTEGER NULL,
    `poster_path` TEXT NULL,
    `backdrop_path` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `collections_name_fold_key`(`name_fold`),
    UNIQUE INDEX `collections_tmdb_collection_id_key`(`tmdb_collection_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collection_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `collection_id` INTEGER NOT NULL,
    `title_id` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,

    UNIQUE INDEX `collection_items_collection_id_title_id_key`(`collection_id`, `title_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collection_refusals` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `collection_id` INTEGER NOT NULL,
    `title_id` INTEGER NOT NULL,

    UNIQUE INDEX `collection_refusals_collection_id_title_id_key`(`collection_id`, `title_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `title_tags` ADD CONSTRAINT `title_tags_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `title_tags` ADD CONSTRAINT `title_tags_tag_id_fkey` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collection_items` ADD CONSTRAINT `collection_items_collection_id_fkey` FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collection_items` ADD CONSTRAINT `collection_items_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collection_refusals` ADD CONSTRAINT `collection_refusals_collection_id_fkey` FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collection_refusals` ADD CONSTRAINT `collection_refusals_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddCheck (à mão): activity.entity passa a aceitar 'collection'
ALTER TABLE `activity`
    DROP CONSTRAINT `activity_entity_ck`,
    ADD CONSTRAINT `activity_entity_ck` CHECK (entity COLLATE utf8mb4_bin IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection'));
