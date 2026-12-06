-- CreateTable
CREATE TABLE "titles" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    "original_name" TEXT,
    "original_name_fold" TEXT,
    "year" INTEGER,
    "overview" TEXT,
    "poster_path" TEXT,
    "backdrop_path" TEXT,
    "tmdb_id" INTEGER,
    "tmdb_kind" TEXT,
    "runtime" INTEGER,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "titles_kind_ck" CHECK (kind IN ('movie','series','anime','other')),
    CONSTRAINT "titles_tmdb_kind_ck" CHECK (tmdb_kind IN ('movie','tv'))
);

-- CreateTable
CREATE TABLE "title_genres" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    CONSTRAINT "title_genres_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "seasons" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT,
    "overview" TEXT,
    "poster_path" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "seasons_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "episodes" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "season_id" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT,
    "overview" TEXT,
    "still_path" TEXT,
    "air_date" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "episodes_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "playables" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "episode_id" INTEGER,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "playables_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT "playables_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "episodes" ("id") ON DELETE CASCADE ON UPDATE RESTRICT
);

-- CreateTable
CREATE TABLE "sources" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "playable_id" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "slot" TEXT,
    "path" TEXT NOT NULL,
    "size" BIGINT NOT NULL DEFAULT 0,
    "probe" JSONB,
    "duration" REAL,
    "video_codec" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "pix_fmt" TEXT,
    "hdr" INTEGER NOT NULL DEFAULT 0,
    "thumbs_vtt_path" TEXT,
    "preview_path" TEXT,
    "poster_path" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "sources_playable_id_fkey" FOREIGN KEY ("playable_id") REFERENCES "playables" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT "sources_role_ck" CHECK (role IN ('original','custom')),
    CONSTRAINT "sources_slot_ck" CHECK (slot IN ('2160p','1080p','720p','360p')),
    CONSTRAINT "sources_role_slot_ck" CHECK ((role = 'original' AND slot IS NULL) OR (role = 'custom' AND slot IS NOT NULL))
);

-- CreateTable
CREATE TABLE "versions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "playable_id" INTEGER NOT NULL,
    "slot" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'off',
    "origin" TEXT,
    "source_id" INTEGER,
    "codec" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "bitrate" INTEGER,
    "peak_bitrate" INTEGER,
    "hls_dir" TEXT,
    "error" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "versions_playable_id_fkey" FOREIGN KEY ("playable_id") REFERENCES "playables" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "versions_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "versions_slot_ck" CHECK (slot IN ('original','2160p','1080p','720p','360p')),
    CONSTRAINT "versions_state_ck" CHECK (state IN ('off','queued','processing','ready','failed')),
    CONSTRAINT "versions_origin_ck" CHECK (origin IN ('passthrough','generated','custom'))
);

-- CreateTable
CREATE TABLE "audio_tracks" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source_id" INTEGER NOT NULL,
    "stream_index" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "label" TEXT,
    "codec" TEXT,
    "channels" INTEGER,
    "is_original" INTEGER NOT NULL DEFAULT 0,
    "enabled" INTEGER NOT NULL DEFAULT 1,
    "is_default" INTEGER NOT NULL DEFAULT 0,
    "rendition_dir" TEXT,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "audio_tracks_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "audio_tracks_state_ck" CHECK (state IN ('queued','processing','ready','failed','unsupported'))
);

-- CreateTable
CREATE TABLE "subtitle_tracks" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source_id" INTEGER NOT NULL,
    "stream_index" INTEGER NOT NULL,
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

-- CreateTable
CREATE TABLE "jobs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "progress" REAL NOT NULL DEFAULT 0,
    "fps" REAL,
    "eta_seconds" REAL,
    "payload" JSONB,
    "error" TEXT,
    "pid" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "started_at" DATETIME,
    "finished_at" DATETIME,
    "target_type" TEXT,
    "target_id" INTEGER,
    "playable_id" INTEGER,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "jobs_playable_id_fkey" FOREIGN KEY ("playable_id") REFERENCES "playables" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "jobs_kind_ck" CHECK (kind IN ('probe','video','audio','subtitle','thumbnails','preview')),
    CONSTRAINT "jobs_resource_ck" CHECK (resource IN ('gpu','cpu','io')),
    CONSTRAINT "jobs_state_ck" CHECK (state IN ('queued','running','done','failed','canceled')),
    CONSTRAINT "jobs_progress_ck" CHECK (progress BETWEEN 0 AND 1),
    CONSTRAINT "jobs_target_type_ck" CHECK (target_type IN ('source','version','audio_track','subtitle_track'))
);

-- CreateTable
CREATE TABLE "activity" (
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
    CONSTRAINT "activity_entity_ck" CHECK (entity IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room')),
    CONSTRAINT "activity_action_ck" CHECK (action IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry'))
);

-- CreateTable
CREATE TABLE "incoming_files" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "path" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "size" BIGINT NOT NULL DEFAULT 0,
    "suggested_kind" TEXT NOT NULL DEFAULT 'movie',
    "suggestion" JSONB NOT NULL,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "incoming_files_suggested_kind_ck" CHECK (suggested_kind IN ('movie','series','anime','other'))
);

-- CreateIndex
CREATE INDEX "titles_name_fold_idx" ON "titles"("name_fold");

-- CreateIndex
CREATE INDEX "titles_original_name_fold_idx" ON "titles"("original_name_fold");

-- CreateIndex
CREATE INDEX "title_genres_name_idx" ON "title_genres"("name");

-- CreateIndex
CREATE UNIQUE INDEX "title_genres_title_id_position_key" ON "title_genres"("title_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "seasons_title_id_number_key" ON "seasons"("title_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "episodes_season_id_number_key" ON "episodes"("season_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "playables_title_id_episode_id_key" ON "playables"("title_id", "episode_id");

-- CreateIndex
CREATE INDEX "sources_playable" ON "sources"("playable_id");

-- CreateIndex
CREATE UNIQUE INDEX "versions_playable_id_slot_key" ON "versions"("playable_id", "slot");

-- CreateIndex
CREATE INDEX "audio_tracks_source" ON "audio_tracks"("source_id");

-- CreateIndex
CREATE INDEX "subtitle_tracks_source" ON "subtitle_tracks"("source_id");

-- CreateIndex
CREATE INDEX "jobs_next" ON "jobs"("state", "resource", "priority" DESC, "id");

-- CreateIndex
CREATE INDEX "jobs_playable" ON "jobs"("playable_id");

-- CreateIndex
CREATE INDEX "activity_entity" ON "activity"("entity", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "incoming_files_path_key" ON "incoming_files"("path");

-- Únicos parciais e gatilhos (à mão, de migrations/001_initial.sql; o Prisma não os descreve)
-- SQLite trata NULL como distinto em UNIQUE: o filme (episode_id nulo) precisa do índice parcial.
CREATE UNIQUE INDEX "playables_movie" ON "playables"("title_id") WHERE "episode_id" IS NULL;
-- Trocar a original = apagar e inserir na mesma transação.
CREATE UNIQUE INDEX "sources_one_original" ON "sources"("playable_id") WHERE "role" = 'original';
CREATE UNIQUE INDEX "sources_one_custom_per_slot" ON "sources"("playable_id", "slot") WHERE "role" = 'custom';

-- A fonte de uma versão precisa ser do mesmo playable.
CREATE TRIGGER "versions_source_same_playable_ins" BEFORE INSERT ON "versions"
WHEN NEW.source_id IS NOT NULL AND (SELECT playable_id FROM sources WHERE id = NEW.source_id) IS NOT NEW.playable_id
BEGIN
  SELECT RAISE(ABORT, 'A fonte pertence a outro playable');
END;
CREATE TRIGGER "versions_source_same_playable_upd" BEFORE UPDATE OF source_id, playable_id ON "versions"
WHEN NEW.source_id IS NOT NULL AND (SELECT playable_id FROM sources WHERE id = NEW.source_id) IS NOT NEW.playable_id
BEGIN
  SELECT RAISE(ABORT, 'A fonte pertence a outro playable');
END;
-- Apagar uma fonte (custom) desliga a versão que dependia dela; sem isso sobraria hls_dir apontando para nada.
CREATE TRIGGER "sources_before_delete" BEFORE DELETE ON "sources"
BEGIN
  UPDATE versions SET state = 'off', origin = NULL, hls_dir = NULL, source_id = NULL WHERE source_id = OLD.id;
END;
