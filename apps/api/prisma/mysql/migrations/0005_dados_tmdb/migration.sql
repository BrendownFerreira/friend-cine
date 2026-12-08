-- Dados do TMDB no título: faixa indicativa (automática e manual), nota, frase, situação, estreia, países e idioma original. Escrita à mão
-- (par da 0005 do SQLite). Todas as colunas são opcionais: título que já existe fica com elas nulas até o refresh.
ALTER TABLE `titles`
    ADD COLUMN `age_rating` VARCHAR(4) NULL,
    ADD COLUMN `age_rating_source` VARCHAR(8) NULL,
    ADD COLUMN `age_rating_manual` VARCHAR(4) NULL,
    ADD COLUMN `vote_average` DOUBLE NULL,
    ADD COLUMN `vote_count` INTEGER NULL,
    ADD COLUMN `tagline` TEXT NULL,
    ADD COLUMN `status` VARCHAR(64) NULL,
    ADD COLUMN `release_date` VARCHAR(10) NULL,
    ADD COLUMN `countries` VARCHAR(255) NULL,
    ADD COLUMN `original_language` VARCHAR(16) NULL,
    ADD CONSTRAINT `titles_age_rating_ck` CHECK (age_rating COLLATE utf8mb4_bin IN ('L','10','12','14','16','18')),
    ADD CONSTRAINT `titles_age_rating_manual_ck` CHECK (age_rating_manual COLLATE utf8mb4_bin IN ('L','10','12','14','16','18')),
    ADD CONSTRAINT `titles_age_rating_source_ck` CHECK (age_rating_source COLLATE utf8mb4_bin IN ('br','us'));
