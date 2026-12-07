# Como contribuir

## Preparar o ambiente

1. Node.js 24 ou mais novo e FFmpeg no `PATH`.
2. `npm install` na raiz (instala os três pacotes do monorepo).
3. `npm run dev` sobe a API em `http://localhost:4000` e a web pelo Vite, com proxy para a API.

## Antes de abrir um pull request

- `npm run check` precisa sair sem erro (TypeScript, svelte-check, ESLint e Vitest).
- `npm run build` precisa sair sem erro.
- Mudança de comportamento vem com teste. Conserto de bug vem com o teste que falhava antes.

## Convenções

- **Contratos primeiro**: rotas, eventos de socket e entidades vivem em `packages/shared` (Zod). A API valida com esses schemas e a web chama tudo por `apiCall`.
- **Idioma**: textos da interface, mensagens de erro, logs e comentários em português do Brasil; código e identificadores em inglês.
- **Caminhos**: o banco guarda caminhos relativos ao `DATA_DIR`; a API só expõe URLs (`/media`, `/images`), nunca caminho de disco.
- **Banco**: o esquema é `apps/api/prisma/schema.prisma` (escrito para MySQL). Depois de editá-lo, rode `npm run db:gerar` (deriva o
  esquema do SQLite) e crie a migração para **os dois** bancos. A do MySQL: `npm run db:migracao -- <nome>` escreve
  `prisma/mysql/migrations/<número>_<nome>/migration.sql` com `prisma migrate diff`; nenhum banco do app é alterado, só o
  `DB_TEST_SHADOW_NAME` (rascunho, que o Prisma esvazia). A do SQLite: `prisma migrate diff --from-migrations prisma/sqlite/migrations
  --to-schema prisma/sqlite/schema.prisma --script --config prisma.sqlite.config.ts` (dentro de `apps/api`), salvo numa pasta nova com o
  mesmo nome. Não use `prisma migrate dev` contra o banco do `.env`: ele aplica as migrações pendentes nesse banco antes de criar a nova.
  Migração já publicada não se edita. As regras escritas à mão (colunas geradas, índices únicos parciais e collations binárias) o
  Prisma não conhece: o arquivo gerado do MySQL traz, mesmo quando você não mexeu nelas, linhas que as desfazem (`DROP` das
  colunas geradas e dos índices únicos parciais, `MODIFY ... JSON`, chaves estrangeiras apagadas e recriadas). Apague do
  `migration.sql` tudo que não é a sua mudança (sem mudança no esquema ele fica vazio) e confira que os CHECKs e gatilhos continuam.
  `npm run test:mysql` roda a suíte da API no MariaDB (exige `DB_TEST_NAME`, `DB_TEST_HOST` e `DB_TEST_USER`: um MariaDB local, com `DB_TEST_PORT` (padrão 3306) e `DB_TEST_PASSWORD` opcionais, sem herdar nada das `DB_*`; recusa o servidor da produção). `db:ensaio`, `db:trazer` e `db:migracao` seguem a mesma regra, e o `DB_TEST_SHADOW_NAME` fica no servidor de teste.
- **Commits**: mensagens no formato `tipo(escopo): descrição` (`feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `style`).

## Onde está o quê

Veja a seção "Estrutura" do [README](README.md) e os documentos em `docs/`.
