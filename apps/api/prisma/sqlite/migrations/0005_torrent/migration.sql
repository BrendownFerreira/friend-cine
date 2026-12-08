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
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "torrents_state_ck" CHECK (state IN ('metadata','choosing','queued','downloading','paused','delivering','done','failed','canceled')),
    CONSTRAINT "torrents_origin_ck" CHECK (origin IN ('magnet','file'))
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
    CONSTRAINT "torrent_files_kind_ck" CHECK (kind IN ('video','subtitle','other')),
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

-- activity recriada: o SQLite não altera CHECK; entity ganha 'torrent' e action ganha 'download'
CREATE TABLE "activity_novo" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "at" DATETIME NOT NULL,
    "actor" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" INTEGER,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "summary" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "activity_entity_ck" CHECK (entity IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection','category','genre','tag','torrent')),
    CONSTRAINT "activity_action_ck" CHECK (action IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry','download'))
);
INSERT INTO "activity_novo" ("id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "created_at", "updated_at")
    SELECT "id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "created_at", "updated_at" FROM "activity";
UPDATE "sqlite_sequence" SET "seq" = COALESCE((SELECT "seq" FROM "sqlite_sequence" WHERE "name" = 'activity'), "seq") WHERE "name" = 'activity_novo';
DROP TABLE "activity";
ALTER TABLE "activity_novo" RENAME TO "activity";
CREATE INDEX "activity_entity" ON "activity"("entity", "entity_id");
