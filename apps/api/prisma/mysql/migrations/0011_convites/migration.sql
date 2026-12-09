-- Convites e redefinição de senha. Escrita à mão (par da 0011 do SQLite). accounts ganha e-mail (único, minúsculo por CHECK em
-- utf8mb4_bin, como o username) e o username passa a ser opcional, mas toda conta tem ao menos um dos dois; account_tokens guarda
-- convite e redefinição (só o SHA-256 do token); activity aceita a entidade 'invite'.
-- AlterTable
ALTER TABLE `accounts`
    MODIFY `username` VARCHAR(32) NULL,
    ADD COLUMN `email` VARCHAR(254) NULL;
CREATE UNIQUE INDEX `accounts_email_key` ON `accounts`(`email`);
ALTER TABLE `accounts`
    ADD CONSTRAINT `accounts_email_ck` CHECK (email COLLATE utf8mb4_bin = LOWER(email)),
    ADD CONSTRAINT `accounts_identity_ck` CHECK (username IS NOT NULL OR email IS NOT NULL);

-- CreateTable
CREATE TABLE `account_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `kind` VARCHAR(16) NOT NULL,
    `email` VARCHAR(254) NULL,
    `account_id` INTEGER NULL,
    `role_id` INTEGER NULL,
    `token_hash` VARCHAR(64) NOT NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `used_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,

    UNIQUE INDEX `account_tokens_token_hash_key`(`token_hash`),
    INDEX `account_tokens_email`(`email`),
    INDEX `account_tokens_account_id`(`account_id`),
    INDEX `account_tokens_role_id`(`role_id`),
    INDEX `account_tokens_created_by`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `account_tokens`
    ADD CONSTRAINT `account_tokens_kind_ck` CHECK (kind COLLATE utf8mb4_bin IN ('invite','reset')),
    ADD CONSTRAINT `account_tokens_email_ck` CHECK (email COLLATE utf8mb4_bin = LOWER(email));

-- activity: entity ganha 'invite'
ALTER TABLE `activity`
    DROP CONSTRAINT `activity_entity_ck`,
    ADD CONSTRAINT `activity_entity_ck` CHECK (entity COLLATE utf8mb4_bin IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection','category','genre','tag','torrent','account','role','session','setting','invite'));

-- AddForeignKey
ALTER TABLE `account_tokens` ADD CONSTRAINT `account_tokens_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_tokens` ADD CONSTRAINT `account_tokens_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `account_tokens` ADD CONSTRAINT `account_tokens_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `accounts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
