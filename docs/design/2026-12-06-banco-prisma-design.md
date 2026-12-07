# Banco de dados da API com Prisma (MySQL ou SQLite)

Data: 2026-12-06. Estado: para aprovação (revisado por um leitor construtor).

## Intenção e porquê

A API vai virar um serviço separado do front no futuro. O primeiro passo é ela guardar os dados num banco
de verdade, escolhido pela configuração, com ORM e migrações, em vez de SQL escrito à mão preso ao SQLite.
O dono já tem um MySQL na rede (`DB_*` no `.env`) e quer usá-lo; a instalação dos amigos continua sem servidor.

## Como é hoje (conferido no código, commit 070bdc1)

- SQLite por `better-sqlite3`, síncrono, aberto em `apps/api/src/index.ts` (`DATA_DIR/friend-cine.db`) e
  decorado como `app.db` (`apps/api/src/app.ts:43`). Migrações em `apps/api/migrations/*.sql` aplicadas por
  `db/migrate.ts` na abertura.
- 11 tabelas: `titles`, `seasons`, `episodes`, `playables`, `sources`, `versions`, `audio_tracks`,
  `subtitle_tracks`, `jobs`, `activity`, `incoming_files`.
- Cerca de 165 chamadas `prepare/exec/transaction` em 15 arquivos; as maiores: `media/service.ts` (56),
  `catalog/incoming.ts` (23), `catalog/titles.ts` (21), `uploads/tus.ts` (15), `catalog/delete.ts` (14),
  `jobs/queue.ts` (13).
- JSON guardado como texto em 6 colunas: `titles.genres`, `incoming_files.suggestion`, `jobs.payload`,
  `sources.probe`, `activity.before`/`after`. SQL próprio do SQLite: `json_each` (filtro por gênero),
  `lastInsertRowid` (9), `ON CONFLICT` (3).
- SQL e regras que só existem no SQLite, além dos acima: a função `fold` registrada para busca e ordem sem
  acento (`catalog/titles.ts:49`, `:82`, `:87`); 3 gatilhos, 3 índices únicos parciais e vários `CHECK`
  (`migrations/001_initial.sql:54`, `:76-77`, `:98-112`), testados um a um em `test/db.test.ts:59-157`; o 409
  detectado por `SQLITE_CONSTRAINT_UNIQUE` (`catalog/conflict.ts:4`); `cancelWhere(where: string)` recebe SQL
  cru (`jobs/queue.ts:183`, chamado de `media/service.ts:183`, `:188`, `:237`).
- A fila não usa transação: a garantia vem de o código ser síncrono numa thread só (`pump()` e `execute()` em
  `jobs/queue.ts:222-237`).
- Os testes abrem SQLite `:memory:` e preparam ou conferem dados com SQL cru (cerca de 126 chamadas em 18
  arquivos, por exemplo `test/catalog/helpers.ts:22`, `test/rooms.helpers.ts:48`).

## Decisões do dono (2026-12-06, ao pé da letra)

1. SQLite continua como opção: "Os dois, escolha no .env".
2. Dados existentes: "Comando de cópia" (lê o SQLite antigo e grava no banco do `.env`, uma vez).
3. ORM: "Prisma".
4. Servidor da rede: "MariaDB" (versão a conferir com `SELECT VERSION()` no começo da construção).
5. Permissões: "Só acessa o fcine" (o usuário não cria bancos).

## Objetivos

- `DB_DRIVER=mysql` ou `sqlite` escolhe o banco; sem `DB_DRIVER`, SQLite (instalação dos amigos igual a hoje).
- Toda leitura e escrita da API passa pelo Prisma Client; nenhum `better-sqlite3` direto no código da API.
- Migrações versionadas por banco, aplicadas sozinhas ao iniciar.
- O contrato REST e os eventos de socket não mudam: as asserções de HTTP e socket dos testes ficam iguais; o
  preparo e a conferência de dados nos testes, hoje em SQL cru, passam para o Prisma.
- `npm run db:copiar` leva os dados do SQLite antigo para o banco configurado.

## Não-objetivos

- Separar API e front agora (só deixar a API pronta para isso).
- Postgres ou outros bancos.
- Mudar a forma das respostas da API.

## Anti-objetivos (falha mesmo funcionando)

- Perder ou duplicar dados na cópia, ou a cópia rodar por cima de um banco que já tem dados.
- Senha do banco em log, mensagem de erro, URL ou resposta da API (`/api/v1/health` diz só o driver).
- `instalar.bat` + `iniciar.bat` passarem a exigir um MySQL ou um passo manual.
- A fila de conversão perder as garantias de hoje (ler e gravar o estado de um job sem outra escrita no meio).

## Abordagens consideradas

- **Kysely**: mesmo código e mesmas migrações nos dois bancos, reescrita perto do SQL atual; sem modelos.
- **Drizzle**: esquema em TS e migrações geradas, mas um esquema e uma pasta de migração por dialeto.
- **Prisma (escolhida pelo dono)**: ORM completo com modelos, relações, cliente gerado e `prisma migrate`.
  Um esquema aceita um banco só; o custo é manter dois clientes gerados e duas pastas de migração.

## O desenho

### Pacotes e versões

`prisma` (CLI) e `@prisma/client` fixos em **7.10.1** (a tag `latest` do npm aponta para `8.0.0-rc.40`;
não usar). Adaptadores `@prisma/adapter-mariadb@7.10.1` (MySQL) e `@prisma/adapter-better-sqlite3@7.10.1`
(SQLite). O CLI vai em `dependencies` da API, porque as migrações rodam na máquina de quem instala.
Atenção: o adaptador do SQLite depende de `better-sqlite3@^12.6`, e a API hoje usa a 13; ao terminar, a
API não usa mais o `better-sqlite3` direto (só o comando de cópia lê o arquivo antigo), então a dependência
direta pode baixar para a 12 e ficar uma cópia só.

### Esquema: um escrito, um derivado

- `apps/api/prisma/schema.prisma` é a fonte, escrito para MySQL (`provider = "mysql"`), com tipos nativos
  onde o padrão não serve (`@db.Text` para sinopse, caminhos e textos longos, já que `String` vira
  `VARCHAR(191)` no MySQL).
- `apps/api/prisma/sqlite/schema.prisma` é gerado por script (`npm run db:gerar`): troca o provider, a saída
  do cliente e remove os `@db.*`. Um teste falha se o derivado estiver velho em relação à fonte.
- Dois clientes gerados (`src/generated/mysql`, `src/generated/sqlite`), com os mesmos modelos. O código da
  API usa os tipos de um deles; a fábrica escolhe o cliente pelo `DB_DRIVER` em tempo de execução.
- Modelos com os mesmos nomes de tabela e coluna de hoje (`@@map`/`@map`), ids inteiros autoincrementais
  (o contrato expõe ids numéricos).

### Tipos que mudam no banco (a API responde igual)

- Datas viram `DateTime`; a API continua respondendo texto ISO.
- As colunas JSON de `suggestion`, `payload`, `probe`, `before`, `after` viram `Json`.
- Gêneros viram uma tabela `title_genres (title_id, name)`, com o filtro por gênero por relação; some o
  `json_each`. A resposta continua `genres: string[]` na ordem gravada.

### Conexão e configuração

- O provider `mysql` do Prisma atende o MariaDB. Risco a conferir na primeira etapa: `Json` no MariaDB é
  `LONGTEXT` com checagem; gravar e ler precisa funcionar (o código não filtra dentro do JSON).
- `config.ts` ganha `DB_DRIVER` (`mysql` | `sqlite`, padrão `sqlite`), `DB_HOST`, `DB_PORT` (padrão 3306),
  `DB_USER`, `DB_PASSWORD`, `DB_NAME`, e `DB_FILE` (SQLite, padrão `DATA_DIR/fcine.db`). Com `mysql`, faltar
  host, usuário ou nome é erro de configuração na inicialização, com mensagem que não mostra a senha.
- O adaptador do MySQL recebe os campos separados (sem montar URL com senha). Para o CLI de migração, que
  pede URL, a URL é montada só no processo do comando, nunca impressa.
- `app.db` passa a ser o Prisma Client; `onClose` chama `$disconnect()`.

### Migrações

- `apps/api/prisma/mysql/migrations` e `apps/api/prisma/sqlite/migrations`, geradas com `prisma migrate dev`
  contra cada banco a partir do esquema correspondente. A primeira migração cria o estado final de hoje
  (001 + 020 juntas, com a tabela de gêneros).
- O usuário não cria bancos: `prisma migrate dev` usa um banco sombra criado à mão pelo dono, apontado por
  `DB_TEST_SHADOW_NAME`; o `README` traz os comandos para criá-lo e dar acesso.
- Ao iniciar (`npm start` e `iniciar.bat`), roda `prisma migrate deploy` com o esquema do driver escolhido,
  antes de subir o servidor. As migrações `.sql` antigas e `db/migrate.ts` saem.
- SQLite: o arquivo novo tem outro nome (`fcine.db`), para o antigo (`friend-cine.db`) não ser migrado por
  cima. Com `DB_DRIVER=sqlite`, se o antigo existe e o banco novo está vazio, a inicialização roda a cópia
  sozinha antes de subir o scanner e o servidor (quem já instalou atualiza sem passo manual). Com
  `DB_DRIVER=mysql` a cópia é sempre pelo comando, e a inicialização só avisa. (Decisão do construtor.) Depois da cópia
  automática fica a marca `DATA_DIR/.copiado-de-friend-cine`, e a partida não copia de novo se o `fcine.db` esvaziar;
  o `db:copiar` não olha a marca.
- `iniciar.bat`/`scripts/windows/iniciar.ps1` hoje só montam o app quando `dist` não existe
  (`iniciar.ps1:15-17`); passam a montar também quando as dependências mudaram, para uma instalação antiga
  receber o Prisma ao atualizar.

### Comando de cópia

`npm run db:copiar [caminho do SQLite antigo]` (padrão `DATA_DIR/friend-cine.db`):
- Abre o antigo só para leitura; recusa se o banco de destino tem linhas em qualquer tabela, menos
  `incoming_files`. Ela também é copiada, com os mesmos ids: o scanner só refaz `importar/`, e os envios (`incoming/`) e as
  originais devolvidas à entrada (`originals/`) ficariam no disco sem linha. As linhas que o destino já tiver nela (só o
  scanner grava ali sem gravar atividade junto) são trocadas pelas do antigo na mesma transação; o scanner refaz as de
  `importar/` que faltarem. (Correção de 2026-12-06, revisão final.)
- Copia tabela por tabela na ordem das chaves estrangeiras, preservando os ids, e ajusta o autoincremento
  do MySQL ao maior id copiado. Converte gêneros para `title_genres` e textos ISO para `DateTime`.
- Tudo numa transação no destino: falhou, nada fica gravado. No fim imprime a contagem por tabela de origem
  e de destino, que precisam bater.
- Não mexe em vídeos, imagens nem no arquivo antigo.

### Regras de integridade continuam no banco (decisão do construtor)

- O Prisma não descreve gatilhos, índices parciais nem `CHECK`. As migrações geradas são completadas à mão com
  essas regras, nos dois bancos, para que um erro de código não grave dado inválido.
- MySQL: índice parcial vira coluna gerada mais índice único; o gatilho `sources_before_delete` e os outros
  dois viram gatilhos do MySQL. `CHECK` vale no MySQL 8.0.16+ e no MariaDB 10.2+.
- O 409 passa a vir do erro de unicidade do Prisma (`P2002`) nos dois bancos, no lugar de
  `SQLITE_CONSTRAINT_UNIQUE`. Os testes de `test/db.test.ts` continuam testando cada regra, nos dois bancos.

### Busca sem acento (decisão do construtor)

`titles` ganha `name_fold` e `original_name_fold` (minúsculas, sem acento), preenchidas pela API ao gravar e
pela cópia, com índice. Busca e ordenação usam essas colunas, com o mesmo resultado nos dois bancos; some a
função `fold` do SQLite. É o único desvio de "mesmas colunas de hoje".

### Fila: uma API por banco (decisão do construtor)

- Uma única instância da API usa cada banco (é o caso de hoje e da separação futura API/front). A
  recuperação na partida, que devolve à fila os jobs `running` e mata o PID gravado (`jobs/queue.ts:146-150`),
  continua valendo só por isso. O README diz que duas APIs no mesmo banco não são suportadas.
- A garantia da fila, que hoje vem do código síncrono, passa a vir de duas coisas: o `pump()` serializado no
  processo (uma execução por vez, sem reentrada) e a troca de estado condicional (`updateMany` com
  `where: { id, state: 'queued' }`, conferindo que mudou 1 linha) antes de começar um job.
- `cancelWhere` passa a receber um filtro tipado do Prisma em vez de SQL cru.

### A reescrita das consultas

- Cada módulo troca as chamadas `prepare/run/get/all` por chamadas do Prisma, que são assíncronas; as
  funções e rotas que dependem delas viram `async`.
- Os trechos que hoje usam `db.transaction` viram `prisma.$transaction(async (tx) => ...)`, com todas as
  leituras que decidem a escrita feitas dentro do mesmo `tx`. Ver a garantia da fila nos anti-objetivos.
- `RETURNING`/`lastInsertRowid` viram o objeto devolvido por `create`; `ON CONFLICT` vira `upsert` ou a
  checagem de violação de unicidade do Prisma (`P2002`), mantendo o 409 de hoje onde ele existe.

### Testes

- A suíte padrão roda em SQLite: um arquivo migrado uma vez (setup global) e copiado para cada teste que
  hoje abre um `:memory:`.
- `npm run test:mysql` roda a mesma suíte contra um MySQL de teste quando configurado. Ele nunca usa o banco
  do `DB_NAME`; usa o banco de `DB_TEST_NAME`, criado à mão pelo dono, e apaga as tabelas dele a cada
  execução. Sem `DB_TEST_NAME`, o comando recusa e explica.
- Teste novo: o esquema SQLite derivado está em dia com a fonte.
- Teste novo: a cópia leva um SQLite antigo de exemplo (criado com as migrações `.sql` de hoje) para o banco
  novo com as contagens batendo, e recusa um destino com dados.

## Ordem de construção

1. Prisma instalado, esquema fonte e derivado, clientes, migrações iniciais, configuração e fábrica, `app.db`
   trocado, harness de teste. A API ainda pode ficar parcialmente no SQL antigo nesta etapa só em ramo.
2. Módulos reescritos um por um, com a suíte verde a cada um: atividade, títulos e temporadas, entrada,
   apagar, uploads, fila de jobs, mídia, salas (log de atividade).
3. Comando de cópia com o teste.
4. `.env.example`, README e `docs/features` com as chaves `DB_*` e os comandos novos.
5. Conferência real: cópia de `data/integracao` para o MySQL do `.env`, servidor subindo com `DB_DRIVER=mysql`,
   catálogo, preparo de um vídeo e uma sala funcionando; o mesmo com SQLite.

## Deixado para quem constrói

Nomes internos de funções e arquivos, o formato exato do script `db:gerar`, o setup global dos testes, e a
forma de esperar o MySQL subir; tudo que não muda o comportamento descrito acima.
