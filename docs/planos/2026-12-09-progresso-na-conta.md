# Plano: progresso de quem assiste, na conta

**Objetivo:** onde cada pessoa parou, o que viu e o que tirou da lista passam a ser da conta e atravessam aparelhos, sem a tela de assistir esperar a rede.

**Arquitetura:** o navegador continua sendo onde as telas leem (agora uma cópia por conta no `localStorage`); toda gravação entra numa fila que sobe em lote para `PUT /api/v1/progress`, e ao abrir o site (e ao a aba voltar a ficar visível) `GET /api/v1/progress` desce o que está na conta. Nos dois sentidos vale o registro com o "quando mudou" mais recente. O servidor guarda duas tabelas novas (`watch_progress`, `watch_hidden`, migração `0012`).

**Pilha:** Fastify 5 + Prisma 7 (MySQL em produção, SQLite em dev e testes), SvelteKit 5 (runes, SPA), contratos Zod em `packages/shared`, simulado MSW em `apps/web/src/mocks`.

**Desenho (a autoridade):**

```
docs/design/2026-12-09-progresso-na-conta-design.md
```

O plano anterior do ramo, molde deste: `docs/planos/2026-12-09-contas-convite-e-login-obrigatorio.md`.

**Conferido em:** a74cba5 docs: desenho do progresso na conta aprovado

**Para quem executa:** as tarefas vão na ordem, e os passos usam `- [ ]`. Cada tarefa deixa `npm run check` verde sozinha e termina num commit. Arquivo fora da lista **Files** da tarefa se reporta, não se edita. O CLAUDE.md da raiz descreve uma versão antiga do projeto: ignore a arquitetura dele.

## Regras de todas as tarefas

- Ramo `dev/plataforma` (já em uso). Não troque de ramo. As três tarefas vão juntas para a produção: nada se publica pela metade.
- Commits sem atribuição de IA (sem `Co-Authored-By`, sem menção a ferramenta). `CLAUDE.md`, `.claude`, `AGENTS.md`, `.agents`, `.superpowers` e `.impeccable` nunca entram no git: `git add` sempre com os caminhos da tarefa, nunca `git add -A` ou `.`.
- Não ler arquivos `.env` (nenhum: `.env`, `.env.producao`, `.env.implantar`, `.env.bak-*`).
- Não instalar dependências. Nenhuma dependência nova nesta frente.
- Nunca rodar migração nem a API contra o banco de produção. Quem executa não sobe banco nem servidor: os testes da API rodam em SQLite; o MariaDB local (`node scripts/test-mysql.mjs`), a fumaça (`apps/web/scripts/fumaca.py`) e a conferência com dois navegadores são passos do orquestrador, na seção "Depois das tarefas".
- `data/integracao` não se apaga.
- Fim de linha: CRLF na árvore, LF no índice. Arquivo novo nasce em CRLF; edição preserva o fim de linha do arquivo. Conferir com `git ls-files --eol <arquivo>` (esperado `i/lf w/crlf`). `npm run db:gerar` grava o schema derivado em LF: conferir com `git diff --ignore-cr-at-eol --stat` que só mudou o conteúdo esperado.
- Textos, mensagens e comentários em português do Brasil, com acentos; identificadores em inglês.
- O progresso de uma conta só sai para a própria conta: nenhuma rota recebe id de conta (a conta é sempre `requireSession(req).id`), nenhuma listagem de outra área o traz, e gravar progresso não grava atividade.
- Teste primeiro: o teste falha, o código entra, o teste passa. Migração publicada não se edita; a do MySQL e a do SQLite são escritas à mão no molde da `0011_convites`, sem rodar `db:migracao`.
- Depois de mexer em `apps/api/prisma/schema.prisma`: `npm run db:gerar` (schema do SQLite) e `npm -w @friend-cine/api run db:cliente` (cliente gerado, fora do git).

### Por onde mais este dado aparece

Tirado de busca no código (`localStorage`, `friend-cine:progresso`, `continuar-oculto`, `DELEGATES`, `recordActivity`) no retrato acima. Cada linha "nunca" tem teste nomeado na tarefa indicada.

| Dado | Onde é gravado ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| Progresso e tirados da lista da conta | `watch_progress`, `watch_hidden` (Task 1) | linhas por conta | só a própria conta, por `getProgress` e pela resposta de `syncProgress`. Nunca outra conta (Task 1: "uma conta nunca lê nem grava o progresso de outra…") |
| Atividade | — | — | nunca: gravar progresso não grava atividade (Task 1: "gravar não grava atividade") |
| Cópia no navegador | `localStorage`, `friend-cine:conta:<conta>:…` (Task 2) | JSON | as telas da conta da sessão. Nunca as telas de outra conta no mesmo navegador (Task 2: "duas contas no mesmo navegador não se enxergam"); pelas ferramentas do navegador, quem usa o aparelho (afastamento 9) |
| Fila pendente | `friend-cine:conta:<conta>:progresso-pendente` (Task 2) | ids | sai só com a sessão da mesma conta. Nunca no pedido de outra (Task 2: "outra conta entrando não manda a fila da anterior") |
| Clone de dev (`db:trazer`) | `apps/api/src/db/clonar.ts` | linhas | quem roda o comando, como o resto do banco (Task 1: "trazer leva o progresso…") |
| Simulado | `friend-cine:mock-progresso` (Task 3) | JSON por conta | só o modo simulado |

## Decisões deste plano (o que o desenho deixou para quem constrói)

- **Rotas** (nomes em `routes`, `packages/shared/src/api/routes.ts`): `getProgress` = `GET /api/v1/progress` → `ProgressState`; `syncProgress` = `PUT /api/v1/progress`, corpo `ProgressBatch` → `ProgressState` (o estado final, no servidor, dos vídeos e títulos mandados que existem). As duas pedem só sessão (sem `permission`, sem `public`). `RouteDef.method` ganha `'PUT'`. O contrato passa de 95 para 97 rotas.
- **Dois relógios por registro.** `watchedAt` (no navegador, o `updatedAt` de hoje): quando a pessoa assistiu; ordena a faixa e decide "tirar da lista". `changedAt`: quando o registro mudou; é o "quando mudou" do desenho e decide quem vence. Ver o afastamento 1.
- **Teto do lote:** `PROGRESS_BATCH_MAX = 200` itens e 200 tirados da lista por pedido; acima, 400 `VALIDATION` pelo Zod. A fila do navegador manda em pedidos de até 200.
- **Atraso da fila:** `FLUSH_DELAY_MS = 10_000`, contado da primeira gravação que entrou na fila vazia (gravações seguintes não o adiam). Pausa grava e espera o atraso; sair da página e esconder a aba mandam na hora, com `keepalive`.
- **Chaves por conta:** `friend-cine:conta:<conta>:progresso:<título>`, `friend-cine:conta:<conta>:progresso-video:<vídeo>`, `friend-cine:conta:<conta>:continuar-oculto:<título>` (JSON `{ hiddenAt: number | null, changedAt: number }`) e a fila `friend-cine:conta:<conta>:progresso-pendente` (JSON `{ videos: number[], hidden: number[] }`, só os ids: o envio lê o registro atual na hora de mandar). Sem conta, nada se lê nem se grava.
- **Chaves sem dono** (as de hoje): `friend-cine:progresso:<título>`, `friend-cine:progresso-video:<vídeo>` e `friend-cine:continuar-oculto:<título>` (número). Só a adoção as lê, e as apaga depois de copiar.
- **"Não visto" é registro zerado:** `position: 0`, `finished: false`, `changedAt` agora, `updatedAt` (assistido) e `duration` do registro anterior. `isCleared(p)` = `!p.finished && p.position < MIN_SAVE_S`; os leitores das telas devolvem `null` para ele, e vídeo com registro zerado não cai no registro do título.
- **Desfazer é gravação nova:** devolve os valores de antes com `changedAt` da hora do desfazer; o que não existia vira registro zerado (vídeo) ou `hiddenAt: null` (tirados da lista).
- **Tabela `watch_progress`** (modelo `WatchProgress`): `id` autoincremento; `account_id` (FK `accounts`, `ON DELETE CASCADE`); `playable_id` (FK `playables`, `CASCADE`); `title_id` (FK `titles`, `CASCADE`; tirado do vídeo pelo servidor, nunca do pedido); `position` DOUBLE (CHECK `watch_progress_position_ck`: `>= 0`); `duration` DOUBLE nulo (CHECK `watch_progress_duration_ck`: nulo ou `> 0`); `finished` BOOLEAN; `watched_at`, `changed_at` DATETIME(3). Único `watch_progress_account_id_playable_id_key`; índices `watch_progress_playable_id`, `watch_progress_title_id`.
- **Tabela `watch_hidden`** (modelo `WatchHidden`): `id`; `account_id` (FK, `CASCADE`); `title_id` (FK, `CASCADE`); `hidden_at` DATETIME(3) nulo (nulo: devolvido à lista); `changed_at` DATETIME(3). Único `watch_hidden_account_id_title_id_key`; índice `watch_hidden_title_id`. As duas tabelas têm `id` porque o clone (`clonar.ts`) lê em lotes ordenados por `id`.
- **A regra do mais recente no servidor:** `changedAt` e `watchedAt` que chegam no futuro viram a hora do servidor; grava se não há linha ou se o `changedAt` (já cortado) é maior que o guardado; igual ou menor é ignorado. Vídeo ou título que não existe é ignorado, sem erro, e não volta na resposta.
- **A resposta do PUT corrige o navegador:** para cada item mandado que não mudou no navegador desde o envio, o que voltou substitui o local (inclusive mais velho, e com a hora cortada); item mandado que não voltou (vídeo ou título apagado) sai do navegador. Ver os afastamentos 3 e 4.
- **O registro do título** (o "último episódio", que só o navegador guarda) se refaz com o que desce, nesta regra (Task 2, `applyRemote`), com os itens em ordem crescente de (`updatedAt`, `playableId`):

```
para cada item R aplicado (o registro do vídeo passou a ser R):
  T = registro do título R.titleId, cru (zerado incluso)
  se isCleared(R): troca T por R só se T existe e T.playableId === R.playableId
  senão troca T por R se: T não existe, ou T.playableId === R.playableId, ou R.updatedAt > T.updatedAt,
                          ou (R.updatedAt === T.updatedAt e T.finished e R.finished)
```

## Onde o desenho se contradiz ou se afasta do código (e como fica)

1. **Um "quando mudou" só contra "marcar não é assistir".** O desenho dá um relógio por registro. O código de hoje (`markSeen`, teste "marcar como visto não puxa o título para o topo") mantém a data do registro ao marcar visto, e "tirar da lista" compara essa data. Com um relógio só, ou marcar visto não atravessaria (a data não muda, o servidor ignora), ou o cartão pularia para o começo da faixa e um título tirado da lista voltaria ao ser marcado. Fica: dois relógios (`watchedAt` e `changedAt`), e `watch_hidden` também ganha `changed_at`, porque o "Desfazer" de "tirar da lista" é uma gravação nova que devolve um valor mais velho.
2. **Uma linha por vídeo contra o registro do título.** O servidor guarda por vídeo; o navegador tem também o registro do título, que diz em que episódio a pessoa está. Fica: o registro do título se refaz pela regra da seção anterior. Limite: num aparelho sem histórico, um título cujo último episódio foi desmarcado pode voltar pelo episódio anterior que tem posição.
3. **"Apagar não atravessa" e o vídeo apagado.** O desenho troca o apagar por gravação. Mas o vídeo apagado no servidor deixaria o registro do navegador vivo para sempre, mandado e ignorado a cada abertura. Fica: o que o servidor ignorou (o vídeo ou o título não existe mais) sai do navegador, na resposta do PUT.
4. **Relógio adiantado.** O desenho só fala do relógio atrasado. O corte para a hora do servidor, sozinho, deixaria o aparelho adiantado vencendo no próprio navegador e mandando de novo a cada abertura. Fica: a resposta do PUT substitui o local (decisões); a gravação do aparelho adiantado vale pela hora em que chega ao servidor. Entra nos limites da documentação.
5. **O mínimo do simulado.** O pedido põe o mínimo do simulado na Task 2. Mas as rotas novas nascem na Task 1, e `impl` em `mocks/handlers.ts` é um `Record` de todas as rotas: sem as duas, o `svelte-check` da Task 1 falha. Fica: a Task 1 põe um simulado que devolve o que recebeu; a Task 2 não mexe no simulado; a Task 3 o completa.
6. **Documentação na Task 3, frases falsas na Task 2.** As frases de `docs/features/web-telas.md` que dizem "o progresso fica só no navegador" ficam falsas no commit da Task 2, então ela as corrige; a Task 3 escreve as seções novas.
7. **Conferência com dois navegadores no simulado.** O simulado guarda o "servidor" no `localStorage` de cada contexto, então dois contextos não dividem nada. Fica: o roteiro roda contra a API local em SQLite, pelo orquestrador.
8. **Backlog: "o navegador como reserva para quem não tem conta".** Com o login obrigatório não há quem use o site sem conta. Fica: sem conta, nada se lê nem se grava.
9. **Sair da conta.** O desenho não diz. Fica: a cópia da conta continua no navegador (é a "cópia local" do caminho 1), invisível para as telas de outra conta, legível pelas ferramentas do navegador por quem usa o aparelho.

## Pontos de atenção da revisão

1. Trocar de conta com um pedido no meio: a resposta da conta anterior não entra na cópia da nova. Teste: Task 2, "troca de conta no meio do pedido…".
2. Aparelho com o relógio adiantado: depois do primeiro envio, o registro local fica com a hora do servidor e não volta a vencer. Testes: Task 1, "data no futuro é cortada…"; Task 2, "relógio adiantado…".
3. Vídeo apagado com registro no navegador: sai na resposta e não é mais mandado. Testes: Task 1, "vídeo inexistente no lote…"; Task 2, "vídeo apagado no servidor…".
4. `localStorage` indisponível ou lançando: a junção e a fila não lançam e as telas seguem como hoje. Teste: Task 2, "sem armazenamento…".
5. Outra aba do mesmo navegador: ao voltar a ficar visível, as telas releem. Teste: Task 2, "voltar a ficar visível…".

## Comandos (medidos neste retrato, Windows, SQLite)

- Um arquivo de teste: `npx vitest run apps/api/test/db.migracao-0011.test.ts`; vários de uma vez, como `npx vitest run apps/api/test/db.migracao-0011.test.ts apps/api/test/auth.conta.test.ts apps/api/test/auth.rotas.test.ts apps/api/test/db.clonar.test.ts` (rodou: `Tests 32 passed | 4 skipped (36)`; os 4 são do MariaDB). Da web: `npx vitest run apps/web/src/lib/assistir apps/web/src/lib/api.test.ts` (rodou: `Test Files 6 passed (6)`, `Tests 67 passed (67)`); `npx vitest run packages/shared/test/contracts.test.ts apps/web/src/mocks` (rodou: `Tests 112 passed (112)`). Um teste: acrescente `-t "<começo do nome>"`.
- Tudo: `npm run check` (tsc + svelte-check + eslint + vitest). Rodou em a74cba5: saída 0, svelte-check `980 FILES 0 ERRORS 0 WARNINGS`, vitest `Test Files 160 passed (160)`, `Tests 1836 passed | 4 skipped (1840)`. Ao fim de cada tarefa o esperado é saída 0, `0 ERRORS`, nenhum arquivo de teste falhando; o total cresce.
- Contrato hoje: `Object.keys(routes)` tem 95 rotas (`packages/shared/test/contracts.test.ts`, que passa).

---

### Task 1: API do progresso (tabelas, rotas e a regra do mais recente)

**Files:**
- Create: `apps/api/prisma/mysql/migrations/0012_progresso/migration.sql`, `apps/api/prisma/sqlite/migrations/0012_progresso/migration.sql`
- Create: `apps/api/src/progress/routes.ts`, `packages/shared/src/domain/progress.ts`
- Create: `apps/api/test/progress.test.ts`, `apps/api/test/db.migracao-0012.test.ts`, `packages/shared/test/progress.test.ts`
- Modify: `apps/api/prisma/schema.prisma`; `apps/api/prisma/sqlite/schema.prisma` (só por `npm run db:gerar`)
- Modify: `apps/api/src/app.ts` (`progressRoutes(app)` logo depois de `meRoutes(app)`), `apps/api/src/db/clonar.ts` (`watch_progress: 'watchProgress', watch_hidden: 'watchHidden'` no começo de `DELEGATES`, antes de `playables`, `titles` e `accounts`)
- Modify (testes): `apps/api/test/auth.rotas.test.ts`, `apps/api/test/db.clonar.test.ts`, `apps/api/test/db.test.ts`
- Modify: `packages/shared/src/index.ts` (`export * from './domain/progress.js'`), `packages/shared/src/api/routes.ts`, `packages/shared/test/contracts.test.ts`
- Modify (o mínimo da web para o check passar): `apps/web/src/mocks/handlers.ts`

**Interfaces:**
- Consumes: o que já existe. `requireSession` (`auth/guard.ts`); `isUniqueViolation` (`catalog/conflict.ts`); `accountSession`, `makeAuthApp`, `TestSession` (`test/auth.helpers.ts`); o molde de `db.migracao-0011.test.ts`.
- Produces (shared, `domain/progress.ts`):
  - `PROGRESS_BATCH_MAX = 200`.
  - `WatchProgressSchema = z.object({ playableId: id, titleId: id, position: z.number().finite().min(0), duration: z.number().finite().positive().nullable(), finished: z.boolean(), watchedAt: z.string().datetime(), changedAt: z.string().datetime() })`, com `id = z.number().int().positive()`.
  - `WatchProgressInputSchema = WatchProgressSchema.omit({ titleId: true })`.
  - `WatchHiddenSchema = z.object({ titleId: id, hiddenAt: z.string().datetime().nullable(), changedAt: z.string().datetime() })`.
  - `ProgressStateSchema = z.object({ items: z.array(WatchProgressSchema), hidden: z.array(WatchHiddenSchema) })`.
  - `ProgressBatchSchema = z.object({ items: z.array(WatchProgressInputSchema).max(PROGRESS_BATCH_MAX).default([]), hidden: z.array(WatchHiddenSchema).max(PROGRESS_BATCH_MAX).default([]) })`.
  - Tipos `WatchProgress`, `WatchHidden`, `ProgressState`, `ProgressBatch` (`z.infer`; `ProgressBatch` é o `z.input`, com as listas opcionais).
- Produces (shared, `api/routes.ts`): `RouteDef.method` com `'PUT'`; `getProgress` com método `'GET'`, caminho `/api/v1/progress` (escrito com `V1`, como as vizinhas) e resposta `ProgressStateSchema`; `syncProgress` com método `'PUT'`, o mesmo caminho, corpo `ProgressBatchSchema` e resposta `ProgressStateSchema`. Respostas em ordem crescente de `playableId` (itens) e de `titleId` (tirados da lista).
- Produces (API): `progressRoutes(app: FastifyInstance): void` em `apps/api/src/progress/routes.ts`; modelos Prisma `WatchProgress` e `WatchHidden` (campos `accountId`, `playableId`, `titleId`, `position`, `duration`, `finished`, `watchedAt`, `changedAt`; `accountId`, `titleId`, `hiddenAt`, `changedAt`), com as relações em `Account`, `Playable` e `Title`.
- Produces (web, mínimo): em `mocks/handlers.ts`, o tipo do método aceita `'put'`; `getProgress` devolve `{ items: [], hidden: [] }`; `syncProgress` devolve os itens recebidos cujo vídeo existe em `fixtures.playables`, com o `titleId` dele, e os tirados da lista recebidos.

- [ ] **Step 1: Escreva os testes da migração** em `apps/api/test/db.migracao-0012.test.ts`, no molde de `db.migracao-0011.test.ts` (`ANTES` vai de `0001_inicial` a `0011_convites`; o mesmo `abrir`, `esvaziarMysql` e `afterAll` que devolve o MariaDB migrado). Antes de aplicar a `0012`: cargo 1, conta 1 (`'ana'`), conta 2 (`'bia'`), título 1, vídeos 1 e 2 do título 1, título 2 com o vídeo 3. No SQLite, `PRAGMA foreign_keys = ON` antes de aplicar a `0012`.

```ts
it('progresso e tirados da lista gravam; a mesma conta com o mesmo vídeo, ou com o mesmo título, é recusada', async () => {
  await banco.exec(progresso(1, 1, 1));
  await banco.exec(progresso(2, 1, 1));
  await banco.exec(oculto(1, 1));
  await expect(banco.exec(progresso(1, 1, 1))).rejects.toThrow(/UNIQUE|Duplicate/);
  await expect(banco.exec(oculto(1, 1))).rejects.toThrow(/UNIQUE|Duplicate/);
  expect([await contar('watch_progress'), await contar('watch_hidden')]).toEqual([2, 1]);
});
it('posição negativa e duração zero são recusadas; duração nula vale', async () => {
  await expect(banco.exec(progresso(1, 1, 1, -1))).rejects.toThrow(/CHECK|CONSTRAINT/);
  await expect(banco.exec(progresso(1, 1, 1, 10, '0'))).rejects.toThrow(/CHECK|CONSTRAINT/);
  await banco.exec(progresso(1, 1, 1, 10, 'NULL'));
});
it('apagar o vídeo leva o progresso dele; apagar o título leva o resto; apagar a conta leva os dois', async () => {
  // ana: vídeos 1, 2 e 3, oculto o título 1; bia: vídeo 1, oculto o título 2
  await banco.exec('DELETE FROM playables WHERE id = 1');
  expect(await banco.all('SELECT account_id, playable_id FROM watch_progress ORDER BY account_id, playable_id')).toEqual([{ account_id: 1, playable_id: 2 }, { account_id: 1, playable_id: 3 }]);
  await banco.exec('DELETE FROM titles WHERE id = 1');
  expect(await banco.all('SELECT playable_id FROM watch_progress')).toEqual([{ playable_id: 3 }]);
  expect(await banco.all('SELECT account_id, title_id FROM watch_hidden')).toEqual([{ account_id: 2, title_id: 2 }]);
  await banco.exec('DELETE FROM accounts WHERE id = 1');
  await banco.exec('DELETE FROM accounts WHERE id = 2');
  expect([await contar('watch_progress'), await contar('watch_hidden')]).toEqual([0, 0]);
});
it('o que existia antes da 0012 continua lá', async () => {
  expect([await contar('accounts'), await contar('titles'), await contar('playables')]).toEqual([2, 2, 3]);
  if (!MYSQL) expect(await banco.all('PRAGMA foreign_key_check')).toEqual([]);
});
it('cria os índices', async () => { /* watch_progress_account_id_playable_id_key, watch_progress_playable_id, watch_progress_title_id, watch_hidden_account_id_title_id_key, watch_hidden_title_id */ });
```

`progresso(conta, video, titulo, posicao = 10, duracao = '7200')` e `oculto(conta, titulo)` montam o `INSERT` com as datas `D` do molde.

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/api/test/db.migracao-0012.test.ts`. Expected (previsão, não medida: a migração não existe): todos falham no `beforeEach` por arquivo `0012_progresso/migration.sql` inexistente.

- [ ] **Step 3: Escreva as duas migrações e o schema.** MySQL à mão, no molde da `0011` (cabeçalho em comentário dizendo o que muda): dois `CREATE TABLE` com `DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`, os CHECK e índices da seção de decisões, as FKs com os nomes do Prisma (`watch_progress_account_id_fkey`, `watch_progress_playable_id_fkey`, `watch_progress_title_id_fkey`, `watch_hidden_account_id_fkey`, `watch_hidden_title_id_fkey`, todas `ON DELETE CASCADE ON UPDATE CASCADE`). SQLite: os dois `CREATE TABLE` com os CHECK e as FKs dentro, e os `CREATE UNIQUE INDEX`/`CREATE INDEX` (nada de recriar tabela, nada de `PRAGMA`). Schema Prisma: os dois modelos e as relações (`Account.watchProgress`, `Account.watchHidden`, `Playable.watchProgress`, `Title.watchProgress`, `Title.watchHidden`); depois `npm run db:gerar` e `npm -w @friend-cine/api run db:cliente`.

- [ ] **Step 4: Rode e veja passar.** Run: `npx vitest run apps/api/test/db.migracao-0012.test.ts apps/api/test/db.migracao-0011.test.ts apps/api/test/db.test.ts`. Expected: todos passam (o `db.test.ts` confere o schema derivado). Em `db.test.ts`, "cria tabelas…" ganha `'watch_progress'` e `'watch_hidden'` na lista.

- [ ] **Step 5: Escreva os testes de contrato** em `packages/shared/test/progress.test.ts` e `contracts.test.ts`:

```ts
it('caminhos e métodos do progresso', () => {
  expect([`${routes.getProgress.method} ${routes.getProgress.path}`, `${routes.syncProgress.method} ${routes.syncProgress.path}`]).toEqual(['GET /api/v1/progress', 'PUT /api/v1/progress']);
});
it('o lote não tem id de conta nem título por item, e tem teto de 200', () => {
  expect(PROGRESS_BATCH_MAX).toBe(200);
  const item = { playableId: 1, position: 10, duration: null, finished: false, watchedAt: '2026-12-09T10:00:00.000Z', changedAt: '2026-12-09T10:00:00.000Z' };
  expect(ProgressBatchSchema.parse({ accountId: 9, items: [{ ...item, titleId: 5 }] })).toEqual({ items: [item], hidden: [] });
  expect(ProgressBatchSchema.safeParse({ items: Array(200).fill(item) }).success).toBe(true);
  expect(ProgressBatchSchema.safeParse({ items: Array(201).fill(item) }).success).toBe(false);
});
it('posição negativa, duração zero e data que não é ISO são recusadas', () => { /* três safeParse com success false */ });
// contracts.test.ts, 'rotas': expect(Object.keys(routes)).toHaveLength(97);
```

- [ ] **Step 6: Escreva os testes da API** em `apps/api/test/progress.test.ts` (molde de classe: `auth.conta.test.ts`, com `makeAuthApp` e `accountSession`; títulos e vídeos criados direto pelo `db`, como `movie()` de `db.test.ts`). No `beforeEach`: `ana` e `bia` (`accountSession`, `permissions: []`), os títulos `t1` e `t2`, os vídeos `p1` e `p2` do `t1`; `T1 < T2 < T3` são datas ISO do passado. `ler(s)` faz o GET; `gravar(s, corpo)` faz o PUT; `item(playableId, changedAt, extra = {})` monta `{ playableId, position: 600, duration: 7200, finished: false, watchedAt: changedAt, changedAt, ...extra }`.

```ts
it('sem sessão, GET e PUT dão 401', async () => {
  expect((await app.inject({ url: '/api/v1/progress' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'PUT', url: '/api/v1/progress', payload: { items: [] } })).statusCode).toBe(401);
});
it('conta nova lê as duas listas vazias; o PUT grava e o GET devolve, com o título tirado do vídeo', async () => {
  expect((await ler(ana)).json()).toEqual({ items: [], hidden: [] });
  await gravar(ana, { items: [{ ...item(p1, T1), titleId: t2 }] }); // o titleId do pedido é ignorado
  expect((await ler(ana)).json().items).toEqual([{ playableId: p1, titleId: t1, position: 600, duration: 7200, finished: false, watchedAt: T1, changedAt: T1 }]);
});
it('uma conta nunca lê nem grava o progresso de outra: o mesmo vídeo em duas sessões fica separado, e accountId no corpo não muda nada', async () => {
  await gravar(ana, { items: [item(p1, T1, { position: 100 })], hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
  expect((await ler(bia)).json()).toEqual({ items: [], hidden: [] });
  await gravar(bia, { accountId: ana.accountId, items: [item(p1, T2, { position: 900 })] });
  expect((await ler(ana)).json().items[0].position).toBe(100);
  expect((await ler(bia)).json().items[0].position).toBe(900);
  expect(await db.watchProgress.count({ where: { accountId: ana.accountId } })).toBe(1);
});
it('o mais recente vence: gravação mais velha que a do servidor é ignorada e a resposta devolve a do servidor; mais nova substitui; igual é ignorada', async () => {
  await gravar(ana, { items: [item(p1, T2, { position: 500 })] });
  const velha = await gravar(ana, { items: [item(p1, T1, { position: 100 })] });
  expect(velha.json().items).toEqual([expect.objectContaining({ position: 500, changedAt: T2 })]);
  expect((await gravar(ana, { items: [item(p1, T2, { position: 999 })] })).json().items[0].position).toBe(500);
  expect((await gravar(ana, { items: [item(p1, T3, { position: 700, finished: true })] })).json().items[0]).toMatchObject({ position: 700, finished: true, changedAt: T3 });
});
it('data no futuro é cortada para a hora do servidor', async () => {
  const antes = Date.now();
  const r = (await gravar(ana, { items: [item(p1, new Date(antes + 3_600_000).toISOString())] })).json().items[0];
  for (const d of [r.changedAt, r.watchedAt]) {
    expect(Date.parse(d)).toBeGreaterThanOrEqual(antes);
    expect(Date.parse(d)).toBeLessThanOrEqual(Date.now());
  }
  // a cortada não trava o vídeo por uma hora: uma gravação de hora certa, logo depois, vence
  await new Promise((ok) => setTimeout(ok, 5));
  expect((await gravar(ana, { items: [item(p1, new Date().toISOString(), { position: 42 })] })).json().items[0].position).toBe(42);
});
it('vídeo inexistente no lote é ignorado sem erro e o resto grava; título inexistente nos tirados da lista também', async () => {
  const r = await gravar(ana, { items: [item(999_999, T1), item(p1, T1)], hidden: [{ titleId: 999_999, hiddenAt: T1, changedAt: T1 }, { titleId: t1, hiddenAt: T1, changedAt: T1 }] });
  expect(r.statusCode).toBe(200);
  expect(r.json().items.map((i: { playableId: number }) => i.playableId)).toEqual([p1]);
  expect(r.json().hidden.map((h: { titleId: number }) => h.titleId)).toEqual([t1]);
});
it('lote acima do teto é 400 e nada grava; no teto grava', async () => {
  expect((await gravar(ana, { items: Array.from({ length: PROGRESS_BATCH_MAX + 1 }, () => item(p1, T1)) })).statusCode).toBe(400);
  expect(await db.watchProgress.count()).toBe(0);
  expect((await gravar(ana, { items: Array.from({ length: PROGRESS_BATCH_MAX }, () => item(p1, T1)) })).statusCode).toBe(200);
});
it('tirar da lista e devolver: o mais recente vence também, e devolver é hiddenAt nulo', async () => {
  await gravar(ana, { hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
  await gravar(ana, { hidden: [{ titleId: t1, hiddenAt: null, changedAt: T2 }] });
  expect((await gravar(ana, { hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] })).json().hidden).toEqual([{ titleId: t1, hiddenAt: null, changedAt: T2 }]);
});
it('apagar o vídeo ou a conta apaga as linhas', async () => {
  await gravar(ana, { items: [item(p1, T1), item(p2, T1)], hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
  await db.playable.delete({ where: { id: p1 } });
  expect((await ler(ana)).json().items.map((i: { playableId: number }) => i.playableId)).toEqual([p2]);
  await db.session.deleteMany({ where: { accountId: ana.accountId } });
  await db.account.delete({ where: { id: ana.accountId } });
  expect([await db.watchProgress.count(), await db.watchHidden.count()]).toEqual([0, 0]);
});
it('gravar não grava atividade', async () => {
  await gravar(ana, { items: [item(p1, T1)], hidden: [{ titleId: t1, hiddenAt: T1, changedAt: T1 }] });
  expect(await db.activity.count()).toBe(0);
});
```

Em `auth.rotas.test.ts`: os dois `as` de método ganham `'PUT'`; "com a sessão de uma conta sem permissão nenhuma…" ganha `'/api/v1/progress'` na lista de endereços que respondem 200. O "toda rota que não é pública: sem sessão é 401…" passa a cobrir as duas rotas sem mudança (o `n` cresce). Em `db.clonar.test.ts`, um teste novo:

```ts
it('trazer leva o progresso e os tirados da lista', async () => {
  // em a: conta, título, vídeo, uma linha de watch_progress e uma de watch_hidden
  const c = await trazerParaSqlite(a, b);
  expect([c.watch_progress, c.watch_hidden]).toEqual([1, 1]);
  expect(await b.watchProgress.findFirstOrThrow()).toMatchObject({ position: 600, finished: false });
});
```

- [ ] **Step 7: Rode e veja falhar.** Run: `npx vitest run apps/api/test/progress.test.ts apps/api/test/db.clonar.test.ts apps/api/test/auth.rotas.test.ts packages/shared/test`. Expected (previsão, não medida): os de `progress.test.ts` falham por rota inexistente (404 do Fastify, que a guarda deixa passar; com as rotas registradas, a mutação que derruba "sem sessão…" é registrá-las com `config: { public: true }`); os do shared, por nome que não existe (`PROGRESS_BATCH_MAX`, `ProgressBatchSchema`, `routes.getProgress`); "trazer leva o progresso…" por `c.watch_progress` indefinido; o de `auth.rotas.test.ts` por 404 em `/api/v1/progress`.

- [ ] **Step 8: Implemente** `progressRoutes`, nos arquivos e com os nomes da seção **Interfaces**:
  - `GET`: `requireSession(req).id`; as linhas da conta nas duas tabelas, em ordem de `playableId` e de `titleId`, com as datas em `toISOString()`.
  - `PUT`: a conta da sessão; a hora do servidor `agora` lida uma vez; os vídeos que existem (`db.playable.findMany({ where: { id: { in } }, select: { id, titleId } })`) e os títulos que existem; o resto do lote se ignora. Numa transação, para cada item na ordem do lote: `changedAt` e `watchedAt` cortados em `agora`; `updateMany` com `{ accountId, playableId, changedAt: { lt: cortado } }`; se não mudou nada e não há linha, `create` (o `titleId` vem do vídeo); violação de único no `create` (outro pedido gravou no meio) cai de novo no `updateMany` condicional. O mesmo para os tirados da lista, por `titleId`. A resposta é a leitura final das linhas da conta para os vídeos e títulos que existem no lote.
  - Nenhuma atividade, nenhum log com o conteúdo do lote.

- [ ] **Step 9: Ajuste o mínimo da web e o clone.** Em `mocks/handlers.ts`: `'put'` no tipo do método de `routeHandlers` e as duas entradas de `impl` descritas em **Interfaces**. Em `clonar.ts`, as duas tabelas no começo de `DELEGATES` (filhas antes das mães; a limpeza do MariaDB de teste em `db.helpers.ts` passa a zerá-las também, pela mesma lista).

- [ ] **Step 10: Rode e veja passar.** Run: o comando do Step 7, depois `npm run check`. Expected: todos os arquivos passam; `npm run check` com saída 0.

- [ ] **Step 11: Commit.** Confira `git status --short` (nada de `CLAUDE.md`, `.claude`, `AGENTS.md`, `.agents`, `.superpowers`, `.impeccable`, `.env*`) e `git ls-files --eol` dos arquivos novos depois do add.

```bash
git add -- apps/api/prisma apps/api/src/progress apps/api/src/app.ts apps/api/src/db/clonar.ts \
  apps/api/test/progress.test.ts apps/api/test/db.migracao-0012.test.ts apps/api/test/auth.rotas.test.ts apps/api/test/db.clonar.test.ts apps/api/test/db.test.ts \
  packages/shared/src packages/shared/test apps/web/src/mocks/handlers.ts
git commit -m "feat(api): progresso de quem assiste na conta (migração 0012)"
```

---

### Task 2: Web com o progresso na conta (chaves por conta, junção, fila, "não visto" e adoção)

**Files:**
- Create: `apps/web/src/lib/assistir/sync.ts`, `apps/web/src/lib/assistir/sync.test.ts`
- Modify: `apps/web/src/lib/assistir/progress.ts`, `apps/web/src/lib/assistir/continue.ts`, `apps/web/src/lib/assistir/track.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/routes/+layout.svelte`
- Modify (comentários que ficam falsos): `apps/web/src/lib/assistir/ContinueRail.svelte` (linha 16: "o progresso fica só neste navegador" → "a cópia da conta neste navegador"), `apps/web/src/routes/sala/[id]/+page.svelte` (linha 91: "cada navegador grava o próprio progresso" → "cada pessoa grava o próprio progresso, na conta")
- Modify (testes): `apps/web/src/lib/assistir/progress.test.ts`, `continue.test.ts`, `track.test.ts`, `apps/web/src/lib/api.test.ts`
- Modify: `docs/features/web-telas.md` (as frases que esta tarefa torna falsas; Step 9)

**Interfaces:**
- Consumes (Task 1): `routes.getProgress`, `routes.syncProgress`, `PROGRESS_BATCH_MAX`, os tipos `ProgressState`, `WatchProgress`, `WatchHidden`; o simulado mínimo (devolve o que recebeu). Do que já existe: `account` (`lib/auth/actor.ts`, `undefined` carregando, `null` sem sessão), `notifyChange` (`assistir/changes.ts`), `apiCall` (`lib/api.ts`).
- Produces (`lib/api.ts`): `apiCall(name, input, init?: { keepalive?: boolean })`; `keepalive` vai para o `fetch`.
- Produces (`assistir/progress.ts`):
  - `Progress` ganha `changedAt: number`; registro gravado antes, sem ele, lê com `changedAt = updatedAt`.
  - `setProgressOwner(accountId: number | null): void`, `progressOwner(): number | null`, `accountKey(suffix: string): string | null` (nulo sem conta).
  - `key(titleId)` e `videoKey(playableId)` passam a `string | null`; `TITLE_KEY_PREFIX` sai e entra `titleKeyPrefix(): string | null`; `LEGACY_PREFIXES = { title: 'friend-cine:progresso:', video: 'friend-cine:progresso-video:', hidden: 'friend-cine:continuar-oculto:' } as const`.
  - `isCleared(p: Progress): boolean`; `readProgress` e `readVideoProgress` devolvem `null` para o zerado, e `readVideoProgress` não cai no registro do título quando o do vídeo existe (zerado inclusive).
  - Crus, para a sincronia: `readVideoRecord(playableId): Progress | null`, `readTitleRecord(titleId): Progress | null`, `writeVideoRecord(p: Progress): void`, `writeTitleRecord(titleId: number, p: Progress): void`, `removeVideoRecord(playableId): void`, `removeTitleRecord(titleId): void`.
  - `HiddenRecord = { hiddenAt: number | null; changedAt: number }`, `readHidden(titleId): HiddenRecord | null`, `writeHidden(titleId: number, r: HiddenRecord): void`, `hiddenKeyPrefix(): string | null`.
  - Fila: `markPending(p: { videos?: number[]; hidden?: number[] }, urgent?: boolean): void`, `readPending(): { videos: number[]; hidden: number[] }`, `dropPending(p: { videos: number[]; hidden: number[] }): void`, `onPending(fn: ((urgent: boolean) => void) | null): void`, `requestFlush(): void` (chama o ouvinte com `true`, sem ids novos).
  - `saveProgress(titleId, p, now)`: mesma assinatura; grava `changedAt: now` e chama `markPending({ videos: [p.playableId] })`.
- Produces (`assistir/continue.ts`): `markUnseen(titleId, playableIds, now = Date.now())` (ganha `now`); `markSeen`, `markUnseen`, `hideFromContinue` e o `Undo` que devolvem gravam `changedAt` e chamam `markPending`. Sem mudança nos outros nomes.
- Produces (`assistir/sync.ts`): `FLUSH_DELAY_MS = 10_000`; `startProgressSync(): () => void`; `pullProgress(): Promise<void>`; `flushProgress(o?: { keepalive?: boolean }): Promise<void>`; `adoptUnowned(): void`; `applyRemote(state: ProgressState, sent?: { videos: Map<number, number>; hidden: Map<number, number> }): boolean` (sem `sent`: aplica o remoto mais novo que o local; com `sent`, o mapa id → `changedAt` mandado: aplica o que voltou onde o local não mudou e tira o que não voltou; devolve se mudou algo).
- Produces (`track.ts`): sair da página (`pagehide`) e esconder a aba gravam e chamam `requestFlush()`.

- [ ] **Step 1: Ajuste os testes de hoje às chaves por conta.** Em `progress.test.ts`, `continue.test.ts` e `track.test.ts`: `setProgressOwner(1)` no `beforeEach` (e `setProgressOwner(null)` no `afterEach`); as chaves literais passam a `friend-cine:conta:1:progresso:<título>` e `friend-cine:conta:1:progresso-video:<vídeo>`; os registros esperados ganham `changedAt` (igual ao `now` da gravação). Mudam de afirmação, com o nome novo:
  - "Desfazer devolve o cartão" → "Desfazer devolve o cartão com uma gravação nova": depois do desfazer, `listContinue()` tem o título 1 e `readHidden(1)` é `{ hiddenAt: null, changedAt: <hora do desfazer> }`.
  - "Desfazer devolve o registro como estava, ou apaga o que não existia" → "Desfazer devolve o registro como estava, com hora nova, e zera o que não existia": `readProgress(1)` volta a `{ playableId: 10, position: 100, updatedAt: 1000, finished: false }` com `changedAt` da hora do desfazer; `readVideoProgress(20)` é `null` e `readVideoRecord(20)` é zerado (`position: 0`, `finished: false`).
  - "não visto: apaga o registro do vídeo e o do título se for dele; Desfazer devolve" → "não visto: zera o vídeo com a hora de agora, e o título se era dele; Desfazer devolve": `readVideoRecord(30)` é `{ playableId: 30, position: 0, duration: 1500, updatedAt: 1000, finished: false, changedAt: 5000 }` (`markUnseen(3, [30], 5000)`), `readVideoProgress(30)` é `null`, e o resto como hoje.
  - "um registro antigo, só do título, também sai ao marcar como não visto": mesma afirmação (`readProgress(1)` nulo); nasce verde.

- [ ] **Step 2: Escreva os testes novos** de `progress.test.ts`, `api.test.ts` e `sync.test.ts`. Em `sync.test.ts` (`// @vitest-environment jsdom`, `localStorage` do jsdom limpo no `beforeEach`, `vi.useFakeTimers()`), `servidor()` troca o `fetch` por um servidor de mentira com a regra da Task 1 (por conta, o mais recente vence, corta o futuro pela hora `relogio()`, padrão `Date.now`, e ignora vídeo fora do conjunto `videos`), que guarda cada pedido em `pedidos` (`{ method, body, keepalive }`) e tem `linha(conta, video)` (a linha guardada, ou `undefined`), `fora` (todo pedido lança `TypeError`), `falhaGet` (só o GET lança), `parado` (nada responde até `solta()`) e `conta` (a do cookie, padrão 1; cada pedido guarda a conta do momento em que saiu, como o cookie). `entrar(id)` faz `account.set({ id, … })`.

```ts
// progress.test.ts
it('duas contas no mesmo navegador não se enxergam: o que a conta 1 grava a conta 2 não lê, e volta ao trocar de novo', () => {
  saveProgress(7, { playableId: 12, position: 600, duration: 7200 }, 1000);
  setProgressOwner(2);
  expect([readProgress(7), readVideoProgress(12)]).toEqual([null, null]);
  saveProgress(7, { playableId: 12, position: 30, duration: 7200 }, 2000);
  setProgressOwner(1);
  expect(readProgress(7)?.position).toBe(600);
});
it('sem conta, ler dá nulo e gravar não grava nada', () => {
  setProgressOwner(null);
  saveProgress(7, { playableId: 12, position: 600, duration: 7200 }, 1000);
  expect(m.size).toBe(0);
  expect(readProgress(7)).toBeNull();
});
it('gravar põe o vídeo na fila pendente da conta, sem repetir', () => {
  saveProgress(7, { playableId: 12, position: 600, duration: 7200 }, 1000);
  saveProgress(7, { playableId: 12, position: 610, duration: 7200 }, 2000);
  expect(JSON.parse(m.get('friend-cine:conta:1:progresso-pendente')!)).toEqual({ videos: [12], hidden: [] });
});

// api.test.ts
it('keepalive vai para o fetch', async () => { /* apiCall('getProgress', {}, { keepalive: true }) → init.keepalive === true; sem o terceiro argumento, undefined */ });

// sync.test.ts
it('ao abrir: o registro do servidor mais novo desce, o do navegador mais novo sobe no mesmo passo', async () => {
  // servidor: vídeo 12 (título 7) position 900, changedAt 3000; vídeo 13 position 50, changedAt 1000
  // navegador da conta 1: vídeo 12 position 600, changedAt 2000; vídeo 13 position 400, changedAt 2500
  entrar(1);
  await vi.runAllTimersAsync();
  expect(readVideoProgress(12)?.position).toBe(900);
  expect(srv.linha(1, 13)).toMatchObject({ position: 400 });
  expect(srv.pedidos.filter((p) => p.method === 'PUT')).toHaveLength(1);
});
it('ao abrir num aparelho sem nada: o registro do título se monta pelo que desceu, sem atropelar o episódio que está no meio', async () => {
  // servidor, título 3: vídeo 31 no meio (updatedAt 5000); vídeos 30 e 32 vistos com updatedAt 5000 (marcados depois)
  entrar(1);
  await vi.runAllTimersAsync();
  expect(readProgress(3)).toMatchObject({ playableId: 31, finished: false });
  expect(listContinue().map((e) => e.titleId)).toEqual([3]);
});
it('a fila junta gravações seguidas num pedido só, com a última posição', async () => {
  entrar(1);
  await vi.runAllTimersAsync();
  srv.pedidos.length = 0;
  for (const [pos, t] of [[100, 1000], [105, 2000], [110, 3000]]) saveProgress(7, { playableId: 12, position: pos, duration: 7200 }, t);
  await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS - 1);
  expect(srv.pedidos).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(srv.pedidos).toHaveLength(1);
  expect(srv.pedidos[0]!.body.items).toEqual([expect.objectContaining({ playableId: 12, position: 110 })]);
});
it('sem rede a fila fica guardada e sai depois, inclusive depois de recarregar', async () => {
  srv.fora = true;
  entrar(1);
  saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
  await vi.runAllTimersAsync();
  expect(readPending()).toEqual({ videos: [12], hidden: [] });
  pararSync(); // simula fechar a aba: solta os ouvintes e o módulo esquece o estado em memória
  srv.fora = false;
  startProgressSync();
  entrar(1);
  await vi.runAllTimersAsync();
  expect(srv.linha(1, 12)).toMatchObject({ position: 100 });
  expect(readPending()).toEqual({ videos: [], hidden: [] });
});
it('ao sair da página a última posição vai na hora, com keepalive', async () => {
  entrar(1);
  await vi.runAllTimersAsync();
  srv.pedidos.length = 0;
  const f = jogador(); // o fakePlayer de track.test.ts
  trackProgress(f.player, { titleId: 7, playableId: 12, duration: 7200 });
  f.s.time = 130;
  window.dispatchEvent(new Event('pagehide'));
  expect(srv.pedidos.at(-1)).toMatchObject({ method: 'PUT', keepalive: true });
  expect(srv.pedidos.at(-1)!.body.items).toEqual([expect.objectContaining({ playableId: 12, position: 130 })]);
});
it('não visto atravessa: o registro velho de outro aparelho não ressuscita', async () => {
  // servidor: vídeo 12 zerado (position 0, changedAt 5000); navegador (o outro aparelho): vídeo 12 visto, changedAt 1000
  entrar(1);
  await vi.runAllTimersAsync();
  expect(readVideoProgress(12)).toBeNull();
  expect(srv.pedidos.filter((p) => p.method === 'PUT').flatMap((p) => p.body.items)).toEqual([]);
});
it('Desfazer atravessa: a gravação nova devolve o registro no servidor', async () => {
  entrar(1);
  saveProgress(7, { playableId: 12, position: 7000, duration: 7200 }, 1000);
  vi.setSystemTime(5000);
  const undo = markUnseen(7, [12]);
  await vi.runAllTimersAsync();
  expect(srv.linha(1, 12)).toMatchObject({ position: 0 });
  vi.setSystemTime(6000);
  undo();
  await vi.runAllTimersAsync();
  expect(srv.linha(1, 12)).toMatchObject({ position: 7000, changedAt: new Date(6000).toISOString() });
});
it('tirar da lista e o Desfazer atravessam', async () => { /* hideFromContinue(7, 5000) → linha oculta no servidor com hiddenAt 5000; undo() às 6000 → hiddenAt null, changedAt 6000 */ });
it('a resposta do servidor corrige o navegador: gravação mais velha que a do servidor fica com a do servidor', async () => {
  // servidor já tem vídeo 12 position 900 changedAt 9000; o GET falha, então o navegador não o viu
  srv.falhaGet = true;
  entrar(1);
  saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
  await vi.runAllTimersAsync();
  expect(readVideoProgress(12)).toMatchObject({ position: 900, changedAt: 9000 });
});
it('relógio adiantado: a resposta com a hora cortada substitui o registro local, que não volta a vencer na próxima abertura', async () => {
  vi.setSystemTime(1_000_000);
  srv.relogio = () => 500_000; // o servidor está atrás do aparelho
  entrar(1);
  saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1_000_000);
  await vi.runAllTimersAsync();
  expect(readVideoRecord(12)?.changedAt).toBe(500_000);
  srv.pedidos.length = 0;
  await pullProgress();
  await vi.runAllTimersAsync();
  expect(srv.pedidos.filter((p) => p.method === 'PUT')).toHaveLength(0);
});
it('vídeo apagado no servidor: o registro local que o servidor ignorou sai do navegador e não volta a ser mandado', async () => {
  // navegador: vídeos 12 e 99 (99 fora de srv.videos)
  entrar(1);
  await vi.runAllTimersAsync();
  expect(readVideoRecord(99)).toBeNull();
  expect(readVideoProgress(12)).not.toBeNull();
});
it('lote acima do teto sai em pedidos de até 200', async () => {
  // 201 vídeos pendentes, todos em srv.videos
  entrar(1);
  await vi.runAllTimersAsync();
  expect(srv.pedidos.filter((p) => p.method === 'PUT').map((p) => p.body.items.length)).toEqual([PROGRESS_BATCH_MAX, 1]);
});
it('a adoção: o progresso sem dono vai para a primeira conta que entra, uma vez só', async () => {
  localStorage.setItem('friend-cine:progresso-video:12', JSON.stringify({ playableId: 12, position: 600, duration: 7200, updatedAt: 1000, finished: false }));
  localStorage.setItem('friend-cine:progresso:7', JSON.stringify({ playableId: 12, position: 600, duration: 7200, updatedAt: 1000, finished: false }));
  localStorage.setItem('friend-cine:continuar-oculto:8', '1500');
  entrar(1);
  await vi.runAllTimersAsync();
  expect(readProgress(7)).toMatchObject({ playableId: 12, position: 600, changedAt: 1000 });
  expect(readHidden(8)).toEqual({ hiddenAt: 1500, changedAt: 1500 });
  expect(srv.linha(1, 12)).toMatchObject({ position: 600 });
  expect(Object.keys(localStorage).filter((k) => !k.startsWith('friend-cine:conta:'))).toEqual([]);
  srv.conta = 2;
  entrar(2);
  await vi.runAllTimersAsync();
  expect(readProgress(7)).toBeNull();
  expect(srv.linha(2, 12)).toBeUndefined();
});
it('a adoção não sobrescreve o progresso mais novo da conta', async () => {
  // servidor da conta 1: vídeo 12 position 900 changedAt 5000; sem dono: vídeo 12 position 600 updatedAt 1000
  entrar(1);
  await vi.runAllTimersAsync();
  expect(readVideoProgress(12)?.position).toBe(900);
  expect(srv.linha(1, 12)).toMatchObject({ position: 900 });
});
it('outra conta entrando troca de histórico e não manda a fila da anterior', async () => {
  srv.fora = true;
  entrar(1);
  saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
  await vi.runAllTimersAsync();
  srv.fora = false;
  srv.conta = 2;
  entrar(2);
  await vi.runAllTimersAsync();
  expect(srv.pedidos.filter((p) => p.method === 'PUT').flatMap((p) => p.body.items)).toEqual([]);
  expect(readProgress(7)).toBeNull();
});
it('troca de conta no meio do pedido: a resposta da conta anterior não entra na cópia da nova', async () => {
  srv.parado = true;
  entrar(1); // o GET da conta 1 fica pendurado
  srv.conta = 2;
  entrar(2);
  srv.solta(); // responde o GET da conta 1, com o vídeo 12
  await vi.runAllTimersAsync();
  expect(readVideoRecord(12)).toBeNull();
});
it('nada espera a rede: com o servidor sem responder, ler e gravar respondem na hora', () => {
  srv.parado = true;
  entrar(1);
  saveProgress(7, { playableId: 12, position: 100, duration: 7200 }, 1000);
  expect(readVideoProgress(12, 7)?.position).toBe(100);
  expect(resumeFrom(readVideoProgress(12, 7), 12)).toBe(100);
});
it('voltar a ficar visível relê as telas na hora e junta com o servidor', async () => {
  entrar(1);
  await vi.runAllTimersAsync();
  const antes = get(changes);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(get(changes)).toBe(antes + 1);
  await vi.runAllTimersAsync();
  expect(srv.pedidos.filter((p) => p.method === 'GET')).toHaveLength(2);
});
it('sem armazenamento, a junção e a fila não lançam', async () => {
  vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom, key: boom, length: 3 });
  expect(() => entrar(1)).not.toThrow();
  await vi.runAllTimersAsync(); // rejeitaria se a junção lançasse
  await expect(flushProgress()).resolves.toBeUndefined();
});
```

`pararSync` é a função devolvida por `startProgressSync()` no `beforeEach`; o teste da recarga a chama e sobe outra.

- [ ] **Step 3: Rode e veja falhar.** Run: `npx vitest run apps/web/src/lib/assistir apps/web/src/lib/api.test.ts`. Expected (previsão, não medida: depende da Task 1 já no código, e as funções novas ainda não existem): `sync.test.ts` inteiro falha no import de `./sync`; os testes ajustados no Step 1 e os novos de `progress.test.ts` falham por nome que não existe (`setProgressOwner`, `readHidden`, `readVideoRecord`); o de `api.test.ts` falha pela afirmação (`keepalive` indefinido). Para o vermelho por afirmação, crie antes `sync.ts` com as funções vazias e `setProgressOwner` sem efeito, rode de novo e anote quais passam contra o vazio: "nada espera a rede…" e "sem armazenamento…" nascem verdes; a mutação que derruba o primeiro é `saveProgress` esperar `flushProgress()` antes de gravar, e a do segundo é tirar o `try` de `readPending`.

- [ ] **Step 4: Implemente `progress.ts` e `continue.ts`** com os nomes da seção **Interfaces**. Dono, chaves e fila em `progress.ts` (a sincronia lê e grava só por ele); `listContinue` lê `titleKeyPrefix()` e `readHidden`; `markSeen` e `markUnseen` gravam `changedAt: now` nos registros que mudam e chamam `markPending({ videos: playableIds })`; `hideFromContinue` grava `{ hiddenAt: now, changedAt: now }` e chama `markPending({ hidden: [titleId] })`; o `snapshot` do `Undo` guarda os registros crus e, ao desfazer, grava-os de volta com `changedAt: Date.now()` (vídeo ausente vira zerado; título ausente volta a ausente, porque o registro do título não sobe; oculto ausente vira `hiddenAt: null`) e chama `markPending`.

- [ ] **Step 5: Implemente `sync.ts`, `track.ts`, `api.ts` e o layout.**
  - `startProgressSync()`: registra `onPending` (com `urgent`, `flushProgress({ keepalive: true })`; sem, arma o relógio de `FLUSH_DELAY_MS` se não há um armado); assina `account`: `undefined` não faz nada; conta com id diferente do último que esta assinatura viu (a primeira leitura depois de `startProgressSync` inclusive; o mesmo id de novo, como depois de trocar a senha, não repete) → `setProgressOwner(id)`, `adoptUnowned()`, `void pullProgress()`; `null` → `setProgressOwner(null)`, desarma o relógio e esquece o último id (entrar de novo na mesma conta junta de novo). Ouvintes: `pagehide` e aba escondida → `flushProgress({ keepalive: true })`; aba visível → `notifyChange()` e `void pullProgress()`; `online` → `void flushProgress()`. Devolve a função que solta tudo.
  - `pullProgress()`: guarda o dono; `apiCall('getProgress', {})`; se o dono mudou, descarta; `applyRemote(estado)`; marca na fila os registros locais mais novos que os do servidor ou ausentes nele (vídeos e tirados da lista); `void flushProgress()` na hora; `notifyChange()` se mudou algo. Falha: nada muda.
  - `flushProgress(o)`: guarda o dono; sem dono ou fila vazia, volta. Monta o lote com os registros crus de agora (vídeo sem registro sai da fila), até `PROGRESS_BATCH_MAX` de cada lista, e manda `syncProgress` (com `keepalive`, só o primeiro lote, sem esperar outro envio em andamento; sem, um envio de cada vez, e o que entrou na fila durante o envio sai no lote seguinte). Resposta com o mesmo dono: `applyRemote(resposta, enviado)` e `dropPending` dos ids cujo `changedAt` local não mudou desde o envio; `notifyChange()` se mudou algo. Falha: a fila fica.
  - `applyRemote`: ISO vira número (`Date.parse`); itens em ordem de (`updatedAt`, `playableId`); a regra do registro do título da seção de decisões; tirados da lista pelo mesmo critério de `changedAt`.
  - `adoptUnowned()`: lê as chaves sem dono (`LEGACY_PREFIXES`); copia cada registro para a chave da conta se a da conta não existe ou tem `changedAt` menor (o sem dono vale `changedAt = updatedAt`; o oculto sem dono, número `n`, vira `{ hiddenAt: n, changedAt: n }`); registro de título sem o do vídeo dele vira também registro do vídeo; marca na fila tudo o que copiou; apaga as chaves sem dono.
  - `track.ts`: o ouvinte de `pagehide` e o de aba escondida chamam `save()` e depois `requestFlush()` (a sincronia também ouve `pagehide`, mas pode ouvir antes do `save`: o segundo envio leva a última posição).
  - `api.ts`: o terceiro argumento de `apiCall` e o `keepalive` no `fetch`.
  - `routes/+layout.svelte`: no `onMount`, `const stop = startProgressSync()` antes do `loadSession()`, e `return stop`.

- [ ] **Step 6: Rode e veja passar.** Run: o comando do Step 3, depois `npm run check`. Expected: todos passam; `npm run check` com saída 0.

- [ ] **Step 7: Confira as buscas.** `grep -rn "TITLE_KEY_PREFIX" apps/web/src` → hoje 4 linhas; depois → nada. `grep -rn "só neste navegador\|cada navegador grava" apps/web/src` → hoje 2 linhas; depois → nada.

- [ ] **Step 8: Corrija as frases que esta tarefa torna falsas** em `docs/features/web-telas.md`. Os trechos são pedaços de linha (as linhas 59, 80, 81, 94 e 309 de hoje), cada um casa uma vez; troque cada "de" pelo "para" logo abaixo dele, sem mexer no resto da linha.

```text
de (linha do "- Faixa "Continue assistindo""):
O progresso fica só no navegador (`localStorage`, sem servidor nem conta; outro aparelho ou navegador começa sem faixa).
para:
O progresso é da conta: as telas leem a cópia deste navegador (`localStorage`, uma por conta), que se junta com a do servidor ao abrir o site e quando a aba volta a ficar visível.

de (linha do "- Botão principal"):
(`friend-cine:progresso:<título>`, um registro por título)
para:
(`friend-cine:conta:<conta>:progresso:<título>`, um registro por título e por conta)

de (linha do "- Marcar como visto e como não visto"):
(o progresso fica só no navegador)
para:
(vale na conta)

de (a mesma linha, no fim):
marcar como não visto apaga o registro do vídeo (e o do título, se apontava para ele).
para:
marcar como não visto grava o registro do vídeo com posição zero e a hora de agora (e o do título, se apontava para ele): as telas o leem como sem registro, e por ser mais novo ele vence o registro velho de outro aparelho.

de (linha do "- Requisitos" de Assistir):
O progresso fica só no navegador (`localStorage`, sem conta nem servidor; além do registro do título, uma cópia por vídeo em `friend-cine:progresso-video:<vídeo>`, que a lista de episódios lê):
para:
O progresso é da conta, com a cópia deste navegador (`localStorage`, por conta: o registro do título e uma cópia por vídeo em `friend-cine:conta:<conta>:progresso-video:<vídeo>`, que a lista de episódios lê):

de (linha do "- Progresso na sala"):
cada navegador grava o próprio progresso do vídeo que a sala toca
para:
cada pessoa grava na própria conta o progresso do vídeo que a sala toca
```

Busca: `grep -ic "fica só no navegador" docs/features/web-telas.md` → hoje 3; depois → 0.

- [ ] **Step 9: Commit.**

```bash
git add -- apps/web/src/lib/assistir apps/web/src/lib/api.ts apps/web/src/lib/api.test.ts apps/web/src/routes/+layout.svelte "apps/web/src/routes/sala/[id]/+page.svelte" docs/features/web-telas.md
git commit -m "feat(web): progresso na conta, com a cópia do navegador, a fila de envio e a adoção do progresso sem dono"
```

---

### Task 3: Simulado do progresso, documentação e roteiro de conferência

**Files:**
- Create: `apps/web/src/mocks/progresso.ts`, `apps/web/src/mocks/progresso.test.ts`
- Modify: `apps/web/src/mocks/handlers.ts` (as duas entradas passam a chamar `mockProgress`), `apps/web/scripts/fumaca.py`
- Modify: `docs/features/web-telas.md`, `docs/features/api-servidor.md`, `CHANGELOG.md`, `docs/backlog.md`

**Interfaces:**
- Consumes: `routes.getProgress`, `routes.syncProgress`, `PROGRESS_BATCH_MAX`, `ProgressState`, `ProgressBatch` (Task 1); `mockAuth.me()` e `mockAuth.actAs('guest' | 'inviter')` (`mocks/auth.ts`; contas 2 e 5, sem troca de senha pendente); `fixtures.playables[].playable.{ id, titleId }` e `fixtures.titles` (`mocks/fixtures.ts`); o comportamento da Task 2 (o site manda a fila ao recarregar).
- Produces: `mockProgress = { get(accountId: number): ProgressState; sync(accountId: number, batch: ProgressBatch): ProgressState }` em `mocks/progresso.ts`, guardado no `localStorage` em `friend-cine:mock-progresso` (`{ [conta]: ProgressState }`; sem armazenamento, na memória), com as regras da API (por conta, o mais recente vence, futuro cortado, vídeo e título que não existem ignorados, resposta com o estado final do que foi mandado). O teto vem do schema da rota (400 pelo `check` de `routeHandlers`).

- [ ] **Step 1: Escreva os testes do simulado** em `apps/web/src/mocks/progresso.test.ts` (molde: `mocks/auth.test.ts`, com `setupServer(...handlers)` e o `call` dele; `beforeEach` com `mockAuth.reset()` e `localStorage.clear()`):

```ts
it('por conta: a convidada e a convidadora não se enxergam', async () => {
  mockAuth.actAs('guest');
  await call('syncProgress', { items: [item(1, T1)] });
  mockAuth.actAs('inviter');
  expect((await call('getProgress')).json).toEqual({ items: [], hidden: [] });
});
it('o mais recente vence e a resposta devolve o que ficou; futuro cortado; vídeo inexistente ignorado', async () => {
  mockAuth.actAs('guest');
  await call('syncProgress', { items: [item(1, T2, { position: 500 })] });
  expect((await call('syncProgress', { items: [item(1, T1, { position: 100 }), item(999_999, T1)] })).json).toEqual({ items: [expect.objectContaining({ playableId: 1, position: 500 })], hidden: [] });
  const r = (await call('syncProgress', { items: [item(1, new Date(Date.now() + 3_600_000).toISOString())] })).json;
  expect(Date.parse(r.items[0].changedAt)).toBeLessThanOrEqual(Date.now());
});
it('lote acima do teto é 400', async () => {
  mockAuth.actAs('guest');
  expect((await call('syncProgress', { items: Array.from({ length: PROGRESS_BATCH_MAX + 1 }, () => item(1, T1)) })).status).toBe(400);
});
it('fica no localStorage: o que uma aba gravou, outra lê', async () => {
  mockAuth.actAs('guest');
  await call('syncProgress', { items: [item(1, T1)] });
  expect(JSON.parse(localStorage.getItem('friend-cine:mock-progresso')!)['2'].items).toHaveLength(1);
});
```

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/web/src/mocks/progresso.test.ts`. Expected (previsão, não medida): falha no import de `./progresso`; com o arquivo vazio, falham "por conta…" e "o mais recente vence…" (o simulado mínimo devolve o que recebeu e o GET vazio); "lote acima do teto…" nasce verde (o schema da Task 1 já recusa; a mutação que o derruba é tirar o `.max` do `ProgressBatchSchema`, e ele não muda nesta tarefa).

- [ ] **Step 3: Implemente `mocks/progresso.ts`** e troque as duas entradas de `impl` por `mockProgress.get(mockAuth.me().account!.id)` e `mockProgress.sync(mockAuth.me().account!.id, body)` (a guarda simulada já garante a sessão).

- [ ] **Step 4: Rode e veja passar.** Run: `npx vitest run apps/web/src/mocks`, depois `npm run check`. Expected: saída 0.

- [ ] **Step 5: Acrescente um passo à fumaça** (`apps/web/scripts/fumaca.py`; quem roda é o orquestrador), logo depois de `passo("retoma de onde parou")`: `pg.wait_for_function("(localStorage.getItem('friend-cine:mock-progresso') || '').includes('\"position\"')")` e `passo("a posição chegou ao servidor simulado")`. A docstring cita o passo novo.

- [ ] **Step 6: Documente.**
  - `docs/features/api-servidor.md`: na tabela de rotas, `GET /api/v1/progress` e `PUT /api/v1/progress` ("pedem sessão; só a conta da sessão"); seção nova "Progresso: `GET` e `PUT /api/v1/progress`" com o contrato (`getProgress`, `syncProgress`), os dois relógios, a regra do mais recente (estrito; igual é ignorado), o corte do futuro, o vídeo e o título que não existem, o teto de 200 por lista (400 acima), a resposta com o estado final, as duas tabelas da `0012` e o que as apaga, e que não há atividade. "Testes" cita `progress.test.ts` e `db.migracao-0012.test.ts`.
  - `docs/features/web-telas.md`: seção nova "Progresso na conta" (depois de "Assistir"): chaves por conta, a junção ao abrir e ao voltar a ficar visível, a fila (atraso de 10 s, lotes de 200, envio na hora ao sair e ao esconder a aba, guardada sem rede), "não visto" e "Desfazer" como gravações, a adoção do progresso sem dono pela primeira conta, a regra do registro do título, e os limites: os 200 títulos da faixa, dois aparelhos ao mesmo tempo (fica o último), relógio atrasado (perde), relógio adiantado (vale a hora de chegada ao servidor), título com o último episódio desmarcado num aparelho sem histórico (afastamento 2), a cópia que fica no navegador depois de sair. Na tabela do "Modo simulado", linha "Progresso": guardado por conta em `friend-cine:mock-progresso`, com as regras da API; dois contextos de navegador não o dividem. E a subseção "Conferência com dois navegadores" (o roteiro do Step 7).
  - `CHANGELOG.md`, em "Adicionado" de "[Não lançado]", no topo: "Progresso na conta: …" (o que atravessa aparelhos, a adoção sem fazer nada, duas contas no mesmo navegador separadas, a migração `0012_progresso`), com link para [telas](docs/features/web-telas.md) e [API](docs/features/api-servidor.md).
  - `docs/backlog.md`: tirar a seção "## Progresso de quem assiste no servidor" inteira (do título até antes do título seguinte).

- [ ] **Step 7: Escreva o roteiro de conferência** na subseção "Conferência com dois navegadores" de `docs/features/web-telas.md`. Roda contra a API local em SQLite numa pasta temporária (`DATA_DIR=<pasta nova> DB_DRIVER=sqlite npm run dev`, sem `.env`), com a conta `admin` da semente (troca a senha no primeiro login) e uma segunda conta criada por convite. Dois contextos de navegador (uma janela normal e uma anônima, ou dois perfis), os dois na conta `admin`:
  1. Contexto A: assistir a um filme até uns minutos, pausar. Contexto B: voltar a ficar visível (trocar de aba e voltar) → o filme aparece em "Continue assistindo" com a mesma barra; abrir o filme → "Retomando de" com a posição de A.
  2. Contexto B: "Marcar como visto" na faixa. Contexto A, visível de novo → o cartão sumiu; na página do título, "Marcar como não visto".
  3. Contexto B, visível de novo → o filme não aparece como visto; "Desfazer" em A logo depois de marcar não visto → em B, de novo visto.
  4. Contexto A: "Tirar da lista" um título; em B ele some da faixa; "Desfazer" em A → volta em B.
  5. Contexto A sem rede (ferramentas do navegador, "Offline"): assistir mais um pouco e pausar; voltar a rede → em B, visível de novo, a posição nova.
  6. Contexto A: sair e entrar com a segunda conta → faixa vazia; voltar à `admin` → o histórico de antes.
  Esperado em cada passo: o que está escrito; nenhum erro na tela nem no console.

- [ ] **Step 8: Confira as buscas.** `grep -c "^## Progresso de quem assiste no servidor" docs/backlog.md` → hoje 1; depois → 0.

- [ ] **Step 9: Commit.**

```bash
git add -- apps/web/src/mocks apps/web/scripts/fumaca.py docs/features/web-telas.md docs/features/api-servidor.md CHANGELOG.md docs/backlog.md
git commit -m "feat(web): simulado do progresso na conta, documentação e roteiro de conferência"
```

---

## Depois das tarefas (orquestrador)

- [ ] **MariaDB local:** sobe o MariaDB descartável (binário 12.2, `127.0.0.1:3307`, que não fica no ar) e roda `node scripts/test-mysql.mjs`. Expected: a suíte da API inteira passa no MariaDB, inclusive `db.migracao-0012.test.ts` e `progress.test.ts` (a corrida do `create` e as datas em `DATETIME(3)`). Nunca o servidor da produção.
- [ ] **Fumaça:** sem outro `vite dev` do mesmo checkout rodando, `python apps/web/scripts/fumaca.py`. Expected: `FUMAÇA PASSOU`, com o passo "a posição chegou ao servidor simulado".
- [ ] **Conferência com dois navegadores:** o roteiro de `docs/features/web-telas.md` ("Conferência com dois navegadores"), contra a API local em SQLite numa pasta temporária, nunca com o `.env`.
- [ ] **Revisão do ramo inteiro**, conferindo: nenhuma rota de progresso com id de conta; a regra do mais recente igual na API, no simulado e no navegador; a tela de assistir sem nenhum `await` de rede novo; a adoção que apaga as chaves sem dono só depois de copiar.
- [ ] **Publicação** é decisão do dono. A `0012` só cria tabelas; a volta não tem migração de descida: antes de publicar, a cópia do banco de produção (`db:copiar`/`db:ensaio`, como nas frentes anteriores) é o caminho de volta. Depois de publicar, o primeiro acesso de cada aparelho sobe o progresso que ele tinha para a primeira conta que entrar nele.
