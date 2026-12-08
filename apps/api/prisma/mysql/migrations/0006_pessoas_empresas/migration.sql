-- Pessoas e empresas do TMDB: elenco, direção e criação do título (people, title_credits) e produtoras e canais
-- (companies, title_companies). Escrita à mão (par da 0006 do SQLite). Tabelas novas, sem dados a levar: o refresh as preenche.
CREATE TABLE `people` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tmdb_person_id` INTEGER NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `photo_path` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `people_tmdb_person_id_key`(`tmdb_person_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `title_credits` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `person_id` INTEGER NOT NULL,
    `role` VARCHAR(16) NOT NULL,
    `character` VARCHAR(255) NULL,
    `position` INTEGER NOT NULL,

    INDEX `title_credits_person_id_idx`(`person_id`),
    UNIQUE INDEX `title_credits_title_id_person_id_role_key`(`title_id`, `person_id`, `role`),
    PRIMARY KEY (`id`),
    CONSTRAINT `title_credits_role_ck` CHECK (role COLLATE utf8mb4_bin IN ('cast','director','creator'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companies` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tmdb_company_id` INTEGER NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `logo_path` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `companies_tmdb_company_id_key`(`tmdb_company_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `title_companies` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title_id` INTEGER NOT NULL,
    `company_id` INTEGER NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `position` INTEGER NOT NULL,

    INDEX `title_companies_company_id_idx`(`company_id`),
    UNIQUE INDEX `title_companies_title_id_company_id_kind_key`(`title_id`, `company_id`, `kind`),
    PRIMARY KEY (`id`),
    CONSTRAINT `title_companies_kind_ck` CHECK (kind COLLATE utf8mb4_bin IN ('studio','network'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `title_credits` ADD CONSTRAINT `title_credits_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `title_credits` ADD CONSTRAINT `title_credits_person_id_fkey` FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `title_companies` ADD CONSTRAINT `title_companies_title_id_fkey` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `title_companies` ADD CONSTRAINT `title_companies_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
