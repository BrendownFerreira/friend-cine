-- Trailer (chave do YouTube) e logo (caminho relativo, como o pôster) do título, vindos do TMDB. Escrita à mão (par da 0008 do MySQL).
-- As colunas são opcionais: título que já existe fica com elas nulas até o refresh.
ALTER TABLE "titles" ADD COLUMN "trailer_key" TEXT;
ALTER TABLE "titles" ADD COLUMN "logo_path" TEXT;
