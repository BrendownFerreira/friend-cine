-- Progresso de quem assiste, na conta. Par da 0012 do MySQL: watch_progress (uma linha por conta e vídeo) e watch_hidden (títulos
-- tirados da lista de continuar assistindo; hidden_at nulo: devolvido). O mais recente por changed_at vence, regra do servidor.
-- Só tabelas novas: nada de recriar tabela nem de PRAGMA.
-- CreateTable
CREATE TABLE "watch_progress" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "account_id" INTEGER NOT NULL,
    "playable_id" INTEGER NOT NULL,
    "title_id" INTEGER NOT NULL,
    "position" REAL NOT NULL,
    "duration" REAL,
    "finished" BOOLEAN NOT NULL,
    "watched_at" DATETIME NOT NULL,
    "changed_at" DATETIME NOT NULL,
    CONSTRAINT "watch_progress_position_ck" CHECK (position >= 0),
    CONSTRAINT "watch_progress_duration_ck" CHECK (duration IS NULL OR duration > 0),
    CONSTRAINT "watch_progress_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "watch_progress_playable_id_fkey" FOREIGN KEY ("playable_id") REFERENCES "playables" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "watch_progress_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "watch_hidden" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "account_id" INTEGER NOT NULL,
    "title_id" INTEGER NOT NULL,
    "hidden_at" DATETIME,
    "changed_at" DATETIME NOT NULL,
    CONSTRAINT "watch_hidden_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "watch_hidden_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "watch_progress_account_id_playable_id_key" ON "watch_progress"("account_id", "playable_id");

-- CreateIndex
CREATE INDEX "watch_progress_playable_id" ON "watch_progress"("playable_id");

-- CreateIndex
CREATE INDEX "watch_progress_title_id" ON "watch_progress"("title_id");

-- CreateIndex
CREATE UNIQUE INDEX "watch_hidden_account_id_title_id_key" ON "watch_hidden"("account_id", "title_id");

-- CreateIndex
CREATE INDEX "watch_hidden_title_id" ON "watch_hidden"("title_id");
