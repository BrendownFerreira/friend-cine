-- Id do IMDb forçado no início do torrent, já resolvido no TMDB. Escrita à mão (par da 0009 do SQLite).
-- Nula nos torrents que já existem e nos que começam sem id.
ALTER TABLE `torrents` ADD COLUMN `identity` JSON NULL;
