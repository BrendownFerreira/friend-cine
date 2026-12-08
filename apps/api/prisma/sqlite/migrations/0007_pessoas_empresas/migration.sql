-- Pessoas e empresas do TMDB: elenco, direção e criação do título (people, title_credits) e produtoras e canais
-- (companies, title_companies). Escrita à mão (par da 0007 do MySQL). Tabelas novas, sem dados a levar: o refresh as preenche.
CREATE TABLE "people" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tmdb_person_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "photo_path" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "people_tmdb_person_id_key" ON "people"("tmdb_person_id");

CREATE TABLE "title_credits" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "person_id" INTEGER NOT NULL,
    "role" TEXT NOT NULL CONSTRAINT "title_credits_role_ck" CHECK (role IN ('cast','director','creator')),
    "character" TEXT,
    "position" INTEGER NOT NULL,
    CONSTRAINT "title_credits_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "title_credits_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "title_credits_person_id_idx" ON "title_credits"("person_id");
CREATE UNIQUE INDEX "title_credits_title_id_person_id_role_key" ON "title_credits"("title_id", "person_id", "role");

CREATE TABLE "companies" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tmdb_company_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "logo_path" TEXT,
    "created_at" DATETIME NOT NULL,
    "updated_at" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "companies_tmdb_company_id_key" ON "companies"("tmdb_company_id");

CREATE TABLE "title_companies" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "title_id" INTEGER NOT NULL,
    "company_id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL CONSTRAINT "title_companies_kind_ck" CHECK (kind IN ('studio','network')),
    "position" INTEGER NOT NULL,
    CONSTRAINT "title_companies_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "title_companies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "title_companies_company_id_idx" ON "title_companies"("company_id");
CREATE UNIQUE INDEX "title_companies_title_id_company_id_kind_key" ON "title_companies"("title_id", "company_id", "kind");
