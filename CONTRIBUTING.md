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
- **Banco**: mudança de esquema é uma migração nova em `apps/api/migrations` (`NNN_area_descricao.sql`); migração já publicada não se edita.
- **Commits**: mensagens no formato `tipo(escopo): descrição` (`feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `style`).

## Onde está o quê

Veja a seção "Estrutura" do [README](README.md) e os documentos em `docs/`.
