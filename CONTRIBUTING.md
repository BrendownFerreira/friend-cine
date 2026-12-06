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
  esquema do SQLite) e crie a migração para **os dois** bancos: a do MySQL com `npm run db:migracao -- <nome>` (usa `DB_SHADOW_NAME`
  como banco de rascunho; cria sem aplicar) e a do SQLite com `prisma migrate dev` ou `prisma migrate diff` pelo `prisma.sqlite.config.ts`.
  Migração já publicada não se edita. As regras escritas à mão (colunas geradas, índices únicos parciais e collations binárias) o
  Prisma não conhece: o `migrate dev` vai propor apagá-las. Revise cada `migration.sql` gerado e mantenha essas regras (e os CHECKs e gatilhos).
  `npm run test:mysql` roda a suíte da API no MariaDB (exige `DB_TEST_NAME`).
- **Commits**: mensagens no formato `tipo(escopo): descrição` (`feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `style`).

## Onde está o quê

Veja a seção "Estrutura" do [README](README.md) e os documentos em `docs/`.
