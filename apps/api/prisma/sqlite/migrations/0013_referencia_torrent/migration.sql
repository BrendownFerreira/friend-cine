-- Referência de torrent por arquivo de origem. Par da 0013 do MySQL: torrent_refs (um torrent por código, com o link completo),
-- source_torrents (qual arquivo do torrent é cada origem) e torrents.magnet (o link do download).
-- Só coluna nova e tabelas novas: nada de recriar tabela nem de PRAGMA.
ALTER TABLE "torrents" ADD COLUMN "magnet" TEXT;

-- CreateTable
CREATE TABLE "torrent_refs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "info_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "magnet" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "torrent_refs_origin_ck" CHECK (origin IN ('magnet','file','manual','recovered'))
);

-- CreateTable
CREATE TABLE "source_torrents" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source_id" INTEGER NOT NULL,
    "ref_id" INTEGER NOT NULL,
    "file_index" INTEGER NOT NULL,
    "file_path" TEXT NOT NULL,
    "file_size" BIGINT NOT NULL,
    "verified" INTEGER NOT NULL DEFAULT 0,
    "created_by" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "source_torrents_verified_ck" CHECK (verified IN (0, 1)),
    CONSTRAINT "source_torrents_file_ck" CHECK (file_index >= 0 AND file_size >= 0),
    CONSTRAINT "source_torrents_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "source_torrents_ref_id_fkey" FOREIGN KEY ("ref_id") REFERENCES "torrent_refs" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "torrent_refs_info_hash_key" ON "torrent_refs"("info_hash");

-- CreateIndex
CREATE UNIQUE INDEX "source_torrents_source_id_key" ON "source_torrents"("source_id");

-- CreateIndex
CREATE INDEX "source_torrents_ref_id" ON "source_torrents"("ref_id");
