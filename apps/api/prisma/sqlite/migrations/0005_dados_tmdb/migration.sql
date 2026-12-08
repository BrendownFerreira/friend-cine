-- Dados do TMDB no título: faixa indicativa (automática e manual), nota, frase, situação, estreia, países e idioma original. Escrita à mão
-- (par da 0005 do MySQL). Todas as colunas são opcionais: título que já existe fica com elas nulas até o refresh.
ALTER TABLE "titles" ADD COLUMN "age_rating" TEXT CONSTRAINT "titles_age_rating_ck" CHECK (age_rating IN ('L','10','12','14','16','18'));
ALTER TABLE "titles" ADD COLUMN "age_rating_source" TEXT CONSTRAINT "titles_age_rating_source_ck" CHECK (age_rating_source IN ('br','us'));
ALTER TABLE "titles" ADD COLUMN "age_rating_manual" TEXT CONSTRAINT "titles_age_rating_manual_ck" CHECK (age_rating_manual IN ('L','10','12','14','16','18'));
ALTER TABLE "titles" ADD COLUMN "vote_average" REAL;
ALTER TABLE "titles" ADD COLUMN "vote_count" INTEGER;
ALTER TABLE "titles" ADD COLUMN "tagline" TEXT;
ALTER TABLE "titles" ADD COLUMN "status" TEXT;
ALTER TABLE "titles" ADD COLUMN "release_date" TEXT;
ALTER TABLE "titles" ADD COLUMN "countries" TEXT;
ALTER TABLE "titles" ADD COLUMN "original_language" TEXT;
