# Banco com Prisma (MariaDB ou SQLite): plano de implementação

> Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Goal:** a API guarda tudo pelo Prisma, num MariaDB/MySQL ou num SQLite escolhido por `DB_DRIVER`, com migrações
versionadas e um comando que copia os dados do SQLite antigo.

**Architecture:** um `schema.prisma` escrito para MySQL é a fonte; um script deriva o do SQLite. Cada banco tem
cliente gerado e pasta de migrações próprios; `createDb(config)` escolhe o cliente e o adaptador em tempo de
execução, e `app.db` passa a ser esse cliente. Os módulos trocam o SQL cru por chamadas assíncronas do Prisma,
com as regras de integridade ainda no banco.

**Tech Stack:** Prisma 7.10.1 (`prisma`, `@prisma/client`, `@prisma/adapter-mariadb`,
`@prisma/adapter-better-sqlite3`), Fastify 5, Vitest 5, Node 24.

**Spec:** `docs/design/2026-12-06-banco-prisma-design.md` (aprovado em 2026-12-06).

**Conferido em:** 070bdc1 feat(api): token de leitura do TMDB em TMDB_API_TOKEN, que vale sobre a chave TMDB_API_KEY

## Global Constraints

- Versões fixas, sem `^`: `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-mariadb@7.10.1`,
  `@prisma/adapter-better-sqlite3@7.10.1`. Nunca a tag `latest` (aponta para `8.0.0-rc.40`). `prisma` vai em
  `dependencies` de `apps/api` (as migrações rodam na máquina de quem instala).
- O contrato REST, os schemas do `packages/shared` e os eventos de socket não mudam. As asserções de HTTP e socket
  dos testes ficam iguais; só o preparo e a conferência de dados mudam de SQL cru para Prisma.
- `DB_PASSWORD` nunca aparece em log, mensagem de erro, URL impressa, resposta da API nem saída de comando.
  `/api/v1/health` ganha só `dbDriver: 'mysql' | 'sqlite'`.
- ESM com `.js` nos imports relativos; mensagens, logs e comentários em português.
- Checkout com CRLF misturado a LF: edite preservando o fim de linha de cada arquivo (nada de `sed -i`).
- Commits sem menção a IA nem `Co-Authored-By`. Nunca apagar `data/integracao` (contém hard links do filme de teste).
- Comando de teste de um arquivo, conferido aqui (16 testes em `apps/api/test/db.test.ts`):
  `npx vitest run apps/api/test/<arquivo>.test.ts`. Suíte inteira: `npm run check`.

### Por onde mais este dado aparece (credenciais do banco)

| Dado | Onde é lido ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| `DB_PASSWORD` | `config.ts` (`loadConfig`) | texto | só o processo da API |
| `DB_PASSWORD` | adaptador MariaDB em `createDb` | campo `password` do objeto de conexão | só o processo |
| URL com senha | só no `env` do processo filho do `prisma migrate deploy` | `DATABASE_URL` | só o filho; nunca impressa |
| `Config` inteiro | `app.config` (decorado no Fastify) | objeto | código da API; nunca serializado em resposta ou log |

Teste nomeado (Task 1): `config: erro de configuração do MySQL não mostra a senha`. Teste nomeado (Task 6):
`health: mostra o driver e nenhuma credencial`.

## Review Focus

1. Dois pedidos ao mesmo tempo que disparam o mesmo job (ou `pump()` reentrando depois do `await`) → o job roda
   uma vez só. Teste na Task 4.
2. Busca "acao" e "ÁÇÃO" acha "Ação", e a ordem com acento é a mesma no SQLite e no MariaDB. Teste na Task 2
   (roda nos dois bancos pelo `test:mysql`).
3. Cópia para um destino com dados → recusa sem gravar nada; cópia que falha no meio → nada gravado. Teste na Task 7.
4. Falha de conexão com o MariaDB (senha errada, servidor fora) → mensagem clara sem a senha, e o processo sai
   com código diferente de 0. Teste na Task 1.
5. Nome repetido (temporada, episódio, arquivo da entrada) → 409 nos dois bancos, vindo de `P2002`, e não 500.
   Teste na Task 2 e na Task 3.

---

### Task 1: Fundação do Prisma

**Files:**
- Create: `apps/api/prisma/schema.prisma` (fonte, MySQL), `apps/api/prisma/sqlite/schema.prisma` (derivado),
  `apps/api/prisma/mysql/migrations/0001_inicial/migration.sql`, `apps/api/prisma/sqlite/migrations/0001_inicial/migration.sql`,
  `apps/api/prisma.mysql.config.ts`, `apps/api/prisma.sqlite.config.ts`, `apps/api/scripts/gerar-schema-sqlite.ts`,
  `apps/api/src/db/migrar.ts`, `apps/api/test/db.helpers.ts`, `apps/api/test/setup-db.ts` (setup global)
- Modify: `apps/api/package.json` (deps, scripts `db:gerar`, `db:cliente`, `build`), `apps/api/src/config.ts`,
  `apps/api/src/db/index.ts`, `apps/api/vitest.config.ts` (criar se não existir, com o setup global), `.gitignore`
  (`apps/api/src/generated/`), `apps/api/test/db.test.ts`
- Delete: nada ainda (as migrações `.sql` antigas saem na Task 6; a cópia da Task 7 as usa como fixture)

**Interfaces:**
- Produces:
  - `type Db = PrismaClient` (tipos do cliente MySQL gerado, `src/generated/mysql`); `createDb(config: Config): Promise<Db>`
    escolhe cliente e adaptador por `config.DB_DRIVER` e conecta.
  - `migrar(config: Config): Promise<void>`: roda `prisma migrate deploy` com o config do driver, URL só no env do filho.
  - `Config` ganha `DB_DRIVER: 'mysql' | 'sqlite'` (padrão `sqlite`), `DB_HOST`, `DB_PORT` (padrão 3306), `DB_USER`,
    `DB_PASSWORD`, `DB_NAME`, `DB_FILE` (padrão `DATA_DIR/fcine.db`), `DB_SHADOW_NAME`, `DB_TEST_NAME` (opcionais).
  - Testes: `testDb(): Promise<Db>` (cópia do SQLite modelo migrado no setup global; com `TEST_DB_DRIVER=mysql`,
    o banco `DB_TEST_NAME` com as tabelas esvaziadas).

- [ ] **Step 1: Conferir o servidor.** Com as chaves do `.env`, rode por script (senha só no objeto de conexão) só
  `SELECT VERSION()` e `SHOW GRANTS`, e anote o resultado no relatório. MariaDB anterior a 10.5 ou sem `CREATE`,
  `ALTER`, `INDEX`, `TRIGGER`, `REFERENCES` no `fcine` → pare e relate.
- [ ] **Step 2: Instalar** as quatro dependências nas versões fixas e conferir no pacote instalado (README/types do
  `prisma` 7.10.1) o formato do `prisma.config.ts`, o flag `--config` do CLI, o gerador `prisma-client` com `output`,
  e as opções dos dois adaptadores (formato de data do SQLite: use `iso8601` se houver a opção). Anote no relatório.
- [ ] **Step 3: Escrever o esquema fonte** a partir de `apps/api/migrations/001_initial.sql` + `020_midia_fila_e_miniaturas.sql`:
  mesmos nomes de tabela e coluna (`@@map`/`@map`), ids `Int @id @default(autoincrement())`, datas `DateTime`,
  `suggestion`/`payload`/`probe`/`before`/`after` como `Json?` conforme a nulidade de hoje, textos longos
  `@db.Text`, tabela nova `title_genres (id, title_id → titles ON DELETE CASCADE, position Int, name)` com
  `@@unique([titleId, position])` e índice em `name`, e em `titles` as colunas `name_fold` e
  `original_name_fold` (`@db.VarChar(255)`, indexadas). Remove `titles.genres`.
- [ ] **Step 4: Script `db:gerar`** (`scripts/gerar-schema-sqlite.ts`): troca `provider = "mysql"` por `"sqlite"`, a
  saída do cliente `../src/generated/mysql` por `../../src/generated/sqlite`, remove todo `@db.*`, grava o derivado
  com cabeçalho "gerado por npm run db:gerar, não edite". `db:cliente` roda `prisma generate` nos dois esquemas.
- [ ] **Step 5: Migrações iniciais** sem banco: `prisma migrate diff --from-empty --to-schema <esquema> --script`
  para cada dialeto, gravado em `0001_inicial/migration.sql` (+ `migration_lock.toml` com o provider). Depois
  acrescente à mão, nos dois arquivos, as regras de `001_initial.sql` que o Prisma não gera: os `CHECK`, os 3
  gatilhos e os 3 índices únicos parciais. No MariaDB, o índice parcial vira coluna gerada `PERSISTENT` (o valor
  quando a condição vale, senão `NULL`) mais índice único nela; o gatilho `sources_before_delete` e os outros dois
  viram `CREATE TRIGGER` do MariaDB com a mesma regra.
- [ ] **Step 6: Escrever os testes que falham.** Reescreva `test/db.test.ts` sobre `testDb()` e Prisma, mantendo
  os 16 casos com as mesmas regras (cada `CHECK`, gatilho e índice parcial continua barrando o mesmo dado) e
  somando:
  - `config: DB_DRIVER padrão é sqlite e DB_FILE fica em DATA_DIR/fcine.db`
  - `config: mysql sem DB_HOST, DB_USER ou DB_NAME é erro que cita a chave que falta`
  - `config: erro de configuração do MySQL não mostra a senha` (com `DB_PASSWORD: 'segredo-xyz'`,
    `expect(String(err)).not.toContain('segredo-xyz')`)
  - `createDb: falha de conexão no MySQL não mostra a senha` (host `127.0.0.1`, porta fechada; mensagem sem a senha)
  - `esquema: o derivado do SQLite está em dia com a fonte` (roda a função do script em memória e compara com o arquivo)
- [ ] **Step 7: Rodar e ver falhar:** `npx vitest run apps/api/test/db.test.ts`. Expected: FAIL (importa `createDb`/`testDb` que não existem).
- [ ] **Step 8: Implementar** `config.ts`, `db/index.ts` (`createDb`), `db/migrar.ts`, o setup global (migra um
  SQLite modelo uma vez com `migrar` e o guarda numa pasta temporária) e `test/db.helpers.ts`. `build` deixa de
  copiar `migrations/` e passa a rodar `db:cliente` antes do `tsc` e copiar `prisma/` para `dist/prisma`.
- [ ] **Step 9: Rodar e passar:** `npx vitest run apps/api/test/db.test.ts`. Expected: PASS, 21 testes.
- [ ] **Step 10: Conferir no MariaDB:** com `DB_TEST_NAME` no `.env`, `TEST_DB_DRIVER=mysql npx vitest run apps/api/test/db.test.ts`.
  Expected: PASS. Sem `DB_TEST_NAME`, anote no relatório que não rodou (o dono cria o banco; Task 8 documenta).
- [ ] **Step 11: Commit** `feat(api): Prisma com esquema MySQL e SQLite derivado, migrações iniciais e regras no banco`.
  O resto da API ainda usa o SQL antigo e não compila: a Task 6 fecha o `tsc -b`.

### Task 2: Atividade, títulos, temporadas e episódios

**Files:**
- Modify: `apps/api/src/activity.ts`, `apps/api/src/catalog/activity.ts`, `apps/api/src/catalog/titles.ts`,
  `apps/api/src/catalog/mappers.ts`, `apps/api/src/catalog/conflict.ts`, os arquivos de temporadas e episódios em
  `apps/api/src/catalog/` que usam `app.db`
- Test: `apps/api/test/catalog/titles.test.ts`, `apps/api/test/catalog/activity.test.ts`, `apps/api/test/catalog/helpers.ts`

**Interfaces:**
- Consumes: `Db`, `testDb()` (Task 1).
- Produces:
  - `recordActivity(tx: Prisma.TransactionClient | Db, input: ActivityInput): Promise<void>` (mesma `ActivityInput`).
  - `orConflict<T>(message: string, fn: () => Promise<T>): Promise<T>` e `isUniqueViolation(err)` por `P2002`.
  - `fold(s: string): string` exportada de `catalog/titles.ts` (minúsculas, NFD sem marcas), usada ao gravar
    `name_fold`/`original_name_fold` e pela cópia (Task 7).
  - `makeApp()` dos testes passa a usar `testDb()`; os `seed*` dos helpers viram `async` com Prisma.

- [ ] **Step 1: Testes que falham.** Porte `helpers.ts`, `titles.test.ts` e `activity.test.ts` para Prisma, com as
  asserções HTTP iguais, e some:
  - `títulos: gênero que se repete em outro título filtra pelos dois` (filtro por `title_genres`)
  - `títulos: gêneros voltam na ordem gravada`
  - `temporada repetida → 409` (já existe? então ele passa a exigir `code: 'CONFLICT'` vindo de `P2002`)
- [ ] **Step 2: Rodar e ver falhar:** `npx vitest run apps/api/test/catalog/titles.test.ts apps/api/test/catalog/activity.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar** com Prisma: busca e ordem por `name_fold` (o teste de `acao`/`ÁÇÃO` em
  `titles.test.ts:105-109` continua), filtro de gênero por relação, escrita com atividade na mesma
  `$transaction`, respostas com datas em ISO (`toISOString()`) e `genres: string[]` pela `position`.
- [ ] **Step 4: Rodar e passar** o mesmo comando, e também com `TEST_DB_DRIVER=mysql` se `DB_TEST_NAME` existir. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(api): títulos, temporadas, episódios e atividade pelo Prisma`.

### Task 3: Entrada, scanner, imagens, TMDB e apagar

**Files:**
- Modify: `apps/api/src/catalog/incoming.ts`, `incoming-store.ts`, `scanner.ts`, `images.ts`, `delete.ts`,
  `plugin.ts`, `apps/api/src/tmdb/client.ts` (se tocar `db`)
- Test: `apps/api/test/catalog/incoming.test.ts`, `scanner.test.ts`, `delete.test.ts`, `images.test.ts`,
  `tmdb.test.ts`, `paths.test.ts`

**Interfaces:**
- Consumes: Task 1 e Task 2 (`orConflict`, `recordActivity`, helpers async).

- [ ] **Step 1: Portar os testes** (preparo e conferência por Prisma; asserções HTTP iguais). Some
  `entrada: mesmo caminho duas vezes → uma linha só` (o `ON CONFLICT` vira `upsert`).
- [ ] **Step 2: Rodar e ver falhar:** `npx vitest run apps/api/test/catalog/incoming.test.ts apps/api/test/catalog/scanner.test.ts apps/api/test/catalog/delete.test.ts apps/api/test/catalog/images.test.ts apps/api/test/catalog/tmdb.test.ts apps/api/test/catalog/paths.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar.** `delete.ts` confia no gatilho `sources_before_delete` dos dois bancos como hoje;
  o apagar com atividade vai numa `$transaction`.
- [ ] **Step 4: Rodar e passar** (e no MariaDB se configurado). Expected: PASS.
- [ ] **Step 5: Commit** `refactor(api): entrada, scanner, imagens e remoção pelo Prisma`.

### Task 4: Fila de jobs assíncrona

**Files:**
- Modify: `apps/api/src/jobs/queue.ts`
- Test: `apps/api/test/jobs/queue.test.ts`

**Interfaces:**
- Produces:
  - `cancelWhere(where: Prisma.JobWhereInput): Promise<void>` (sai o SQL cru; os chamadores mudam na Task 5).
  - `enqueue(input: EnqueueInput): Promise<JobRow>`; o resto da API pública da classe mantém nomes e eventos.

- [ ] **Step 1: Testes que falham.** Porte `queue.test.ts` e some:
  - `fila: pump chamado várias vezes seguidas inicia o job uma vez só`
  - `fila: job que já saiu de queued não é reclamado` (troca condicional `updateMany({ where: { id, state: 'queued' } })` com `count === 1`)
- [ ] **Step 2: Rodar e ver falhar:** `npx vitest run apps/api/test/jobs/queue.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar.** `pump()` serializado (uma execução por vez; pedido durante a execução marca
  "rodar de novo" em vez de reentrar); reclamar o job pela troca condicional antes de chamar o handler; a
  recuperação na partida (`queue.ts:146-150`) igual, com o comentário de "uma API por banco".
- [ ] **Step 4: Rodar e passar.** Expected: PASS.
- [ ] **Step 5: Commit** `refactor(api): fila de jobs pelo Prisma, com pump serializado e reclamação condicional`.

### Task 5: Mídia, probe e uploads

**Files:**
- Modify: `apps/api/src/media/service.ts`, `apps/api/src/media/probe.ts`, `apps/api/src/uploads/tus.ts`
- Test: `apps/api/test/media/*.test.ts`, `apps/api/test/media/fixtures.ts`, `apps/api/test/catalog/uploads.test.ts`,
  `apps/api/test/replace-original.test.ts`

**Interfaces:**
- Consumes: `cancelWhere(where: Prisma.JobWhereInput)` (Task 4), helpers (Task 2).

- [ ] **Step 1: Portar os testes** (preparo por Prisma; asserções iguais).
- [ ] **Step 2: Rodar e ver falhar:** `npx vitest run apps/api/test/media apps/api/test/catalog/uploads.test.ts apps/api/test/replace-original.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar.** Cada `db.transaction` vira `$transaction(async (tx) => …)` com as leituras que
  decidem a escrita dentro do `tx` (inclusive `activateVersion` relendo a fonte); `JSON.parse/stringify` das
  colunas `Json` sai (o Prisma devolve o objeto).
- [ ] **Step 4: Rodar e passar.** Expected: PASS.
- [ ] **Step 5: Commit** `refactor(api): mídia, probe e uploads pelo Prisma`.

### Task 6: Salas, servidor e limpeza do SQLite direto

**Files:**
- Modify: `apps/api/src/rooms/routes.ts`, `apps/api/src/server.ts`, `apps/api/src/app.ts`, `apps/api/src/index.ts`,
  `apps/api/src/routes/health.ts`, `packages/shared/src/api/routes.ts` (só `health.response` ganha `dbDriver`),
  `apps/api/package.json`, `package.json` (`start`)
- Delete: `apps/api/migrations/` (mova para `apps/api/test/fixtures/sqlite-antigo/` como fixture da Task 7), `apps/api/src/db/migrate.ts`
- Test: `apps/api/test/rooms.*.ts`, `app.test.ts`, `server.test.ts`, `shutdown.test.ts`, `smoke.test.ts`, `catalog/tmdb.test.ts`

**Interfaces:**
- Produces: `index.ts`: `loadConfig` → `migrar(config)` → `createDb(config)` → `createServer`; fechar chama `db.$disconnect()`.

- [ ] **Step 1: Portar os testes** e somar `health: mostra o driver e nenhuma credencial` (resposta tem
  `dbDriver: 'sqlite'` e não contém nenhum valor `DB_*`).
- [ ] **Step 2: Rodar e ver falhar** os arquivos listados. Expected: FAIL.
- [ ] **Step 3: Implementar**, remover o uso direto de `better-sqlite3` do código da API (só a Task 7 o usa, para ler
  o arquivo antigo) e baixar a dependência direta para `better-sqlite3@^12.6.0`, alinhada ao adaptador.
- [ ] **Step 4: Rodar `npm run check`.** Expected: `tsc`, svelte-check e eslint sem erro; todos os testes passando.
  Busca de conferência: `grep -rn "better-sqlite3\|\.prepare(" apps/api/src` → nada (hoje acha 140 linhas).
- [ ] **Step 5: Commit** `refactor(api): salas e servidor pelo Prisma; API sem SQL cru do SQLite`.

### Task 7: Cópia do SQLite antigo

**Files:**
- Create: `apps/api/src/db/copiar.ts`, `apps/api/scripts/db-copiar.ts`
- Modify: `apps/api/src/index.ts` (cópia automática no SQLite), `apps/api/package.json` e `package.json` (`db:copiar`)
- Test: `apps/api/test/db.copiar.test.ts`

**Interfaces:**
- Consumes: `fold` (Task 2), fixture `test/fixtures/sqlite-antigo/` (Task 6).
- Produces: `copiarSqliteAntigo(origem: string, db: Db): Promise<Record<string, { origem: number; destino: number }>>`;
  lança `AppError('CONFLICT', 'O banco de destino já tem dados…', 409)` se qualquer tabela, menos `incoming_files`, tiver linhas.

- [ ] **Step 1: Testes que falham** (o SQLite antigo é criado no teste com os `.sql` da fixture e semeado):
  - `cópia: leva títulos, gêneros, temporadas, episódios, fontes, versões, faixas, jobs e atividade com os mesmos ids`
  - `cópia: contagens de origem e destino batem por tabela`
  - `cópia: destino com dados → recusa e não grava nada`
  - `cópia: falha no meio → destino continua vazio` (força erro numa linha inválida)
  - `cópia: incoming_files não é copiada e é esvaziada`
  - `cópia: name_fold preenchido e datas ISO viram DateTime iguais`
  - `partida: SQLite antigo presente e banco novo vazio → cópia automática; banco novo com dados → não copia`
- [ ] **Step 2: Rodar e ver falhar:** `npx vitest run apps/api/test/db.copiar.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar**: origem aberta com `readonly: true`; destino numa `$transaction` com timeout longo;
  ordem das chaves estrangeiras; ids preservados; no MariaDB, `ALTER TABLE … AUTO_INCREMENT` acima do maior id copiado.
- [ ] **Step 4: Rodar e passar** (e no MariaDB se configurado). Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): comando db:copiar e cópia automática do SQLite antigo na primeira partida`.

### Task 8: Configuração, inicialização e documentação

**Files:**
- Modify: `.env.example` (bloco `DB_*` com comentários, `DB_DRIVER=sqlite`), `README.md` (tabela de variáveis, MariaDB:
  criar `fcine_shadow` e `fcine_test` e dar acesso ao `fcine`; "uma API por banco"; `db:copiar`, `test:mysql`),
  `scripts/windows/iniciar.ps1` (rodar `npm install` e `npm run build` quando `package-lock.json` for mais novo que
  `apps/api/dist/index.js`), `package.json` (`test:mysql` = `TEST_DB_DRIVER=mysql vitest run apps/api`, recusa sem
  `DB_TEST_NAME`), `docs/features/api-catalogo.md`, `CHANGELOG.md`
- Test: `scripts/testar-instaladores.sh` (o teste dos instaladores que já existe), mais `-DryRun` rodado à mão

- [ ] **Step 1:** aplicar as mudanças; `iniciar.ps1 -DryRun` com um `package-lock.json` tocado mostra o passo
  "Atualizando dependências".
- [ ] **Step 2:** `npm run check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs: banco MariaDB ou SQLite, cópia e inicialização atualizada`.

### Task 9: Conferência real (orquestrador)

- [ ] `SELECT VERSION()` registrado; `npm run test:mysql` com `DB_TEST_NAME` (se o dono criou o banco).
- [ ] `npm run db:copiar data/integracao/friend-cine.db` com `DB_DRIVER=mysql` (o arquivo tem `-wal`/`-shm` ao lado:
  a origem é aberta só para leitura, sem apagá-los); contagens batendo.
- [ ] Servidor com `DB_DRIVER=mysql`: catálogo mostra Jogos Vorazes, preparar um vídeo, sala em duas abas sincroniza.
- [ ] O mesmo com `DB_DRIVER=sqlite` numa pasta nova (cópia automática a partir de uma cópia do arquivo antigo).
