-- Progresso de quem assiste, na conta. Escrita à mão (par da 0012 do SQLite). watch_progress guarda uma linha por conta e vídeo
-- (posição, duração, visto, quando foi assistido e quando o registro mudou); watch_hidden guarda os títulos que a conta tirou da
-- lista de continuar assistindo (hidden_at nulo: devolvido à lista). O mais recente por changed_at vence, regra do servidor.
-- CreateTable
CREATE TABLE `watch_progress` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `playable_id` INTEGER NOT NULL,
    `title_id` INTEGER NOT NULL,
    `position` DOUBLE NOT NULL,
    `duration` DOUBLE NULL,
    `finished` BOOLEAN NOT NULL,
    `watched_at` DATETIME(3) NOT NULL,
    `changed_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `watch_progress_account_id_playable_id_key`(`account_id`, `playable_id`),
    INDEX `watch_progress_playable_id`(`playable_id`),
    INDEX `watch_progress_title_id`(`title_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `watch_hidden` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `title_id` INTEGER NOT NULL,
    `hidden_at` DATETIME(3) NULL,
    `changed_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `watch_hidden_account_id_title_id_key`(`account_id`, `title_id`),
    INDEX `watch_hidden_title_id`(`title_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `watch_progress`
    ADD CONSTRAINT `watch_progress_position_ck` CHECK (`position` >= 0),
    ADD CONSTRAINT `watch_progress_duration_ck` CHECK (`duration` IS NULL OR `duration` > 0);

-- AddForeignKey
ALTER TABLE `watch_progress` ADD CONSTRAINT `watch_progress_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `watch_progress` ADD CONSTRAINT `watch_progress_playable_id_fkey` FOREIGN KEY (`playable_id`) REFERENCES `playables`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `watch_progress` ADD CONSTRAINT `watch_progress_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `watch_hidden` ADD CONSTRAINT `watch_hidden_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `watch_hidden` ADD CONSTRAINT `watch_hidden_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
