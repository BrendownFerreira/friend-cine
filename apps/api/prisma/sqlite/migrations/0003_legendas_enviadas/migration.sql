-- Legenda enviada pelo dono não vem de uma faixa do arquivo: stream_index nulo a marca.
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_subtitle_tracks" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source_id" INTEGER NOT NULL,
    "stream_index" INTEGER,
    "language" TEXT NOT NULL,
    "label" TEXT,
    "format" TEXT,
    "forced" INTEGER NOT NULL DEFAULT 0,
    "enabled" INTEGER NOT NULL DEFAULT 1,
    "is_default" INTEGER NOT NULL DEFAULT 0,
    "supported" INTEGER NOT NULL DEFAULT 1,
    "vtt_path" TEXT,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "subtitle_tracks_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "subtitle_tracks_state_ck" CHECK (state IN ('queued','processing','ready','failed','unsupported'))
);
INSERT INTO "new_subtitle_tracks" ("id", "source_id", "stream_index", "language", "label", "format", "forced", "enabled", "is_default", "supported", "vtt_path", "state", "created_at", "updated_at") SELECT "id", "source_id", "stream_index", "language", "label", "format", "forced", "enabled", "is_default", "supported", "vtt_path", "state", "created_at", "updated_at" FROM "subtitle_tracks";
-- o INSERT acima baixa a sequência para max(id): devolve a antiga, para o id de uma faixa apagada não ser reusado
UPDATE "sqlite_sequence" SET "seq" = COALESCE((SELECT "seq" FROM "sqlite_sequence" WHERE "name" = 'subtitle_tracks'), "seq") WHERE "name" = 'new_subtitle_tracks';
DROP TABLE "subtitle_tracks";
ALTER TABLE "new_subtitle_tracks" RENAME TO "subtitle_tracks";
CREATE INDEX "subtitle_tracks_source" ON "subtitle_tracks"("source_id");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
