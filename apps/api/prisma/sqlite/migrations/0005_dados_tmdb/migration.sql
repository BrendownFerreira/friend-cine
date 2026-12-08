-- Dados do TMDB no título: faixa indicativa (automática e manual), nota, frase, situação, estreia e países. Escrita à mão
-- (par da 0005 do MySQL). Todas as colunas são opcionais: título que já existe fica com elas nulas até o refresh.
ALTER TABLE "titles" ADD COLUMN "age_rating" TEXT;
ALTER TABLE "titles" ADD COLUMN "age_rating_source" TEXT;
ALTER TABLE "titles" ADD COLUMN "age_rating_manual" TEXT;
ALTER TABLE "titles" ADD COLUMN "vote_average" REAL;
ALTER TABLE "titles" ADD COLUMN "vote_count" INTEGER;
ALTER TABLE "titles" ADD COLUMN "tagline" TEXT;
ALTER TABLE "titles" ADD COLUMN "status" TEXT;
ALTER TABLE "titles" ADD COLUMN "release_date" TEXT;
ALTER TABLE "titles" ADD COLUMN "countries" TEXT;
