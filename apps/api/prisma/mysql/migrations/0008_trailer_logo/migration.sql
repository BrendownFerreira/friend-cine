-- Trailer (chave do YouTube) e logo (caminho relativo, como o pôster) do título, vindos do TMDB. Escrita à mão (par da 0008 do SQLite).
-- As colunas são opcionais: título que já existe fica com elas nulas até o refresh.
ALTER TABLE `titles`
    ADD COLUMN `trailer_key` VARCHAR(32) NULL,
    ADD COLUMN `logo_path` TEXT NULL;
