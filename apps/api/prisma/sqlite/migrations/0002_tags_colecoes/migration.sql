-- CreateTable
CREATE TABLE "tags" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "title_tags" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "tag_id" INTEGER NOT NULL,
    CONSTRAINT "title_tags_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "title_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tmdb_keyword_names" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tmdb_keyword_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "collections" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "name_fold" TEXT NOT NULL,
    "tmdb_collection_id" INTEGER,
    "poster_path" TEXT,
    "backdrop_path" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "collection_items" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "collection_id" INTEGER NOT NULL,
    "title_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "collection_items_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collection_items_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "collection_refusals" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "collection_id" INTEGER NOT NULL,
    "title_id" INTEGER NOT NULL,
    CONSTRAINT "collection_refusals_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collection_refusals_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "tags_name_fold_key" ON "tags"("name_fold");

-- CreateIndex
CREATE UNIQUE INDEX "title_tags_title_id_tag_id_key" ON "title_tags"("title_id", "tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "tmdb_keyword_names_tmdb_keyword_id_key" ON "tmdb_keyword_names"("tmdb_keyword_id");

-- CreateIndex
CREATE UNIQUE INDEX "collections_name_fold_key" ON "collections"("name_fold");

-- CreateIndex
CREATE UNIQUE INDEX "collections_tmdb_collection_id_key" ON "collections"("tmdb_collection_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_items_collection_id_title_id_key" ON "collection_items"("collection_id", "title_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_refusals_collection_id_title_id_key" ON "collection_refusals"("collection_id", "title_id");

-- activity recriada (à mão): o SQLite não altera CHECK; a lista de entity ganha 'collection'
PRAGMA foreign_keys=OFF;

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
    CONSTRAINT "activity_entity_ck" CHECK (entity IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection')),
    CONSTRAINT "activity_action_ck" CHECK (action IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry'))
);
INSERT INTO "activity_novo" ("id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "created_at", "updated_at")
    SELECT "id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "created_at", "updated_at" FROM "activity";
DROP TABLE "activity";
ALTER TABLE "activity_novo" RENAME TO "activity";
CREATE INDEX "activity_entity" ON "activity"("entity", "entity_id");

PRAGMA foreign_keys=ON;
