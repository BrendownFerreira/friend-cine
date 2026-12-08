-- Torrent na Entrada: o torrent, os arquivos dele e as legendas que chegam soltas.
-- CreateTable
CREATE TABLE "torrents" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "info_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'metadata',
    "total_size" BIGINT NOT NULL DEFAULT 0,
    "chosen_size" BIGINT NOT NULL DEFAULT 0,
    "downloaded" BIGINT NOT NULL DEFAULT 0,
    "error" TEXT,
    "added_by" TEXT NOT NULL,
    "dismissed_at" DATETIME,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "torrent_files" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "torrent_id" INTEGER NOT NULL,
    "file_index" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "size" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "chosen" INTEGER NOT NULL DEFAULT 0,
    "locked_reason" TEXT,
    "incoming_id" INTEGER,
    "used_in" TEXT,
    "created_at" DATETIME NOT NULL,
    CONSTRAINT "torrent_files_torrent_id_fkey" FOREIGN KEY ("torrent_id") REFERENCES "torrents" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "torrent_files_incoming_id_fkey" FOREIGN KEY ("incoming_id") REFERENCES "incoming_files" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loose_subtitles" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "torrent_id" INTEGER,
    "path" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL,
    CONSTRAINT "loose_subtitles_torrent_id_fkey" FOREIGN KEY ("torrent_id") REFERENCES "torrents" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "torrents_info_hash" ON "torrents"("info_hash");

-- CreateIndex
CREATE INDEX "torrents_state" ON "torrents"("state");

-- CreateIndex
CREATE INDEX "torrent_files_incoming_id" ON "torrent_files"("incoming_id");

-- CreateIndex
CREATE UNIQUE INDEX "torrent_files_torrent_id_file_index_key" ON "torrent_files"("torrent_id", "file_index");

-- CreateIndex
CREATE INDEX "loose_subtitles_torrent_id" ON "loose_subtitles"("torrent_id");

-- CreateIndex
CREATE UNIQUE INDEX "loose_subtitles_path_key" ON "loose_subtitles"("path");
