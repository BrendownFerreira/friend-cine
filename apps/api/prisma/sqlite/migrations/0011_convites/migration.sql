-- Convites e redefinição de senha. Par da 0011 do MySQL. accounts ganha e-mail (único, minúsculo por CHECK) e o username passa a
-- ser opcional, mas toda conta tem ao menos um dos dois; account_tokens guarda convite e redefinição (só o SHA-256 do token);
-- activity aceita a entidade 'invite'. O SQLite não altera coluna nem CHECK: accounts e activity são recriadas, com as chaves
-- estrangeiras desligadas (com elas ligadas, o DROP de accounts apagaria as sessões pelo CASCADE).
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_accounts" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "username" TEXT,
    "email" TEXT,
    "display_name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role_id" INTEGER NOT NULL,
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "disabled_at" DATETIME,
    "last_login_at" DATETIME,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "accounts_username_ck" CHECK (username = lower(username)),
    CONSTRAINT "accounts_email_ck" CHECK (email = lower(email)),
    CONSTRAINT "accounts_identity_ck" CHECK (username IS NOT NULL OR email IS NOT NULL),
    CONSTRAINT "accounts_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_accounts" ("id", "username", "display_name", "password_hash", "role_id", "must_change_password", "disabled_at", "last_login_at", "created_at", "updated_at")
    SELECT "id", "username", "display_name", "password_hash", "role_id", "must_change_password", "disabled_at", "last_login_at", "created_at", "updated_at" FROM "accounts";
-- o INSERT acima baixa a sequência para max(id): devolve a antiga, para o id de uma conta apagada não ser reusado
UPDATE "sqlite_sequence" SET "seq" = COALESCE((SELECT "seq" FROM "sqlite_sequence" WHERE "name" = 'accounts'), "seq") WHERE "name" = 'new_accounts';
DROP TABLE "accounts";
ALTER TABLE "new_accounts" RENAME TO "accounts";
CREATE UNIQUE INDEX "accounts_username_key" ON "accounts"("username");
CREATE UNIQUE INDEX "accounts_email_key" ON "accounts"("email");
CREATE INDEX "accounts_role_id" ON "accounts"("role_id");

CREATE TABLE "new_activity" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "at" DATETIME NOT NULL,
    "actor" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" INTEGER,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "summary" TEXT NOT NULL,
    "account_id" INTEGER,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "activity_entity_ck" CHECK (entity IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room','collection','category','genre','tag','torrent','account','role','session','setting','invite')),
    CONSTRAINT "activity_action_ck" CHECK (action IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry','download','login','logout')),
    CONSTRAINT "activity_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_activity" ("id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "account_id", "created_at", "updated_at")
    SELECT "id", "at", "actor", "entity", "entity_id", "action", "before", "after", "summary", "account_id", "created_at", "updated_at" FROM "activity";
UPDATE "sqlite_sequence" SET "seq" = COALESCE((SELECT "seq" FROM "sqlite_sequence" WHERE "name" = 'activity'), "seq") WHERE "name" = 'new_activity';
DROP TABLE "activity";
ALTER TABLE "new_activity" RENAME TO "activity";
CREATE INDEX "activity_entity" ON "activity"("entity", "entity_id");
CREATE INDEX "activity_account_id" ON "activity"("account_id");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateTable
CREATE TABLE "account_tokens" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "email" TEXT,
    "account_id" INTEGER,
    "role_id" INTEGER,
    "token_hash" TEXT NOT NULL,
    "created_by" INTEGER,
    "created_at" DATETIME NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "used_at" DATETIME,
    "revoked_at" DATETIME,
    CONSTRAINT "account_tokens_kind_ck" CHECK (kind IN ('invite','reset')),
    CONSTRAINT "account_tokens_email_ck" CHECK (email = lower(email)),
    CONSTRAINT "account_tokens_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "account_tokens_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "account_tokens_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "accounts" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "account_tokens_token_hash_key" ON "account_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "account_tokens_email" ON "account_tokens"("email");

-- CreateIndex
CREATE INDEX "account_tokens_account_id" ON "account_tokens"("account_id");

-- CreateIndex
CREATE INDEX "account_tokens_role_id" ON "account_tokens"("role_id");

-- CreateIndex
CREATE INDEX "account_tokens_created_by" ON "account_tokens"("created_by");
