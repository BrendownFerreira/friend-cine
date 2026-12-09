# Plano: contas por convite e login obrigatório

**Objetivo:** só entra quem foi convidado; cada pessoa tem conta (e-mail e senha), e o site inteiro (catálogo, salas e os dois sockets) fica atrás do login.

**Arquitetura:** estende as contas que já existem (`accounts`, cargos, sessão em cookie, guarda global). A conta ganha e-mail; convite e redefinição são tokens de uso único numa tabela só (`account_tokens`, guardados como SHA-256); a guarda inverte o padrão (toda rota pede sessão, salvo as públicas declaradas); a web perde o apelido e ganha `/convite`, `/redefinir` e `/conta`.

**Pilha:** Fastify 5 + Prisma 7 (MySQL em produção, SQLite em dev e testes), SvelteKit 5 (runes, SPA), contratos Zod em `packages/shared`, simulado MSW em `apps/web/src/mocks`.

**Desenho (a autoridade):**

```
docs/design/2026-12-09-contas-convite-e-login-obrigatorio-design.md
```

O desenho anterior, para contexto: `docs/design/2026-12-08-admin-e-login-design.md`. O pedido deste plano o dá como aprovado pelo dono; o arquivo do desenho ainda diz "aguardando a aprovação do dono" na linha 3.

**Conferido em:** 1b74c44 docs: desenho das contas por convite e do login obrigatório

**Para quem executa:** as tarefas vão na ordem, e os passos usam `- [ ]`. Cada tarefa deixa `npm run check` verde sozinha e termina num commit. Arquivo fora da lista **Files** da tarefa se reporta, não se edita. O CLAUDE.md da raiz descreve uma versão antiga do projeto: ignore a arquitetura dele.

## Regras de todas as tarefas

- Ramo `dev/plataforma` (já em uso). Não troque de ramo. As cinco tarefas vão juntas para a produção: nada se publica pela metade.
- Commits sem atribuição de IA (sem `Co-Authored-By`, sem menção a ferramenta). `CLAUDE.md`, `.claude`, `AGENTS.md`, `.agents`, `.superpowers` e `.impeccable` nunca entram no git: `git add` sempre com os caminhos da tarefa, nunca `git add -A` ou `.`.
- Não ler arquivos `.env` (nenhum: `.env`, `.env.producao`, `.env.implantar`, `.env.bak-*`). Editar `.env.example` pode.
- Não instalar dependências. Nenhuma dependência nova nesta frente (o driver de SMTP fica para depois, e a instalação será perguntada ao dono).
- Nunca rodar migração nem a API contra o banco de produção. Quem executa não sobe banco nem servidor: os testes da API rodam em SQLite; o MariaDB local (`node scripts/test-mysql.mjs`) e o roteiro de fumaça (`apps/web/scripts/fumaca.py`, que sobe o servidor do simulado) são passos do orquestrador, na seção "Depois das tarefas".
- `data/integracao` não se apaga.
- Fim de linha: CRLF na árvore, LF no índice. Arquivo novo nasce em CRLF; edição preserva o fim de linha do arquivo. Conferir com `git ls-files --eol <arquivo>` (esperado `i/lf w/crlf`). `npm run db:gerar` grava o schema derivado em LF: conferir com `git diff --ignore-cr-at-eol --stat` que só mudou o conteúdo esperado.
- Textos, mensagens e comentários em português do Brasil, com acentos; identificadores em inglês.
- Segredo nunca em log, URL que chega ao servidor ou resposta de listagem: senha, token de sessão, token de convite, token de redefinição e o hash de qualquer um deles. O token do convite e o da redefinição saem uma vez só, na resposta de quem os gera, e viajam no fragmento (`#`), que o navegador não manda ao servidor.
- Teste primeiro: o teste falha, o código entra, o teste passa. Migração publicada não se edita; a do MySQL é escrita à mão no molde da `0010_contas`, sem rodar `db:migracao`.
- Depois de mexer em `apps/api/prisma/schema.prisma`: `npm run db:gerar` (schema do SQLite) e `npm -w @friend-cine/api run db:cliente` (cliente gerado, fora do git).

### Por onde mais este dado aparece

Tirado de busca no código (`tokenHash`, `token`, `email`, `#senha`) no retrato acima. Cada linha "nunca" tem teste nomeado na tarefa indicada.

| Dado | Onde é gravado ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| Token do convite | `newToken()` em `apps/api/src/auth/tokens.ts`; o banco guarda só `account_tokens.token_hash` | campo `token` da resposta de `createInvite` e `renewInvite`; a tela monta `<origem da aba>/convite#<token>` | quem tem `invites.manage`, uma vez. Nunca em `listInvites`, na atividade nem no log (Task 1: "criar convite…", "nenhum token… no log") |
| Token da redefinição | idem | campo `token` de `createResetLink`; a tela monta `<origem da aba>/redefinir#<token>` | quem tem `accounts.manage`, uma vez. Nunca na atividade nem no log (Task 1: "gerar link…", "nenhum token… no log") |
| Token na volta | corpo JSON de `inviteCheck`, `authRegister`, `resetCheck`, `authReset` | corpo de POST, nunca na URL | só o servidor |
| `account_tokens.token_hash` e `sessions.token_hash` | banco | hex de 64 | ninguém: nenhum select de listagem o traz; o clone para dev leva `account_tokens` sem linhas, como `sessions` (Task 1: `db.clonar.test.ts`, só no MariaDB) |
| E-mail | `accounts.email`, `account_tokens.email` | texto minúsculo | `listInvites` (`invites.manage`); `listAccounts` e `listSessions` (`accounts.manage`); a própria conta (`authMe`, `/conta`); resumo da atividade (`activity.read`); `inviteCheck` (quem tem o token) |
| Senha do registro e da redefinição | corpo do POST; o banco guarda só o scrypt | — | ninguém (Task 1: as respostas e a atividade não a trazem) |
| Senha da sala (`#senha=`) quando a pessoa sem sessão é levada ao login | fragmento do endereço | fragmento, nunca na query do `next` | só o navegador (Task 3: `loginRedirect`) |

## Decisões deste plano (o que o desenho deixou para quem constrói)

- **Token:** 32 bytes aleatórios em base64url (43 caracteres), como o da sessão; o banco guarda `hashToken(token)` de `apps/api/src/auth/sessions.ts`. Validade: convite `INVITE_TTL_MS = 7 * 24 * 60 * 60_000`, redefinição `RESET_TTL_MS = 24 * 60 * 60_000`, contadas da criação.
- **Lista de convites:** sem paginação (são poucos), do mais novo para o mais velho (`createdAt` desc, `id` desc), com todos os estados.
- **Rotas novas** (nomes em `routes`, `packages/shared/src/api/routes.ts`):

| Nome | Método e caminho | Guarda | Corpo → resposta |
|---|---|---|---|
| `inviteCheck` | `POST /api/v1/auth/invite/check` | pública, limite por endereço | `{ token }` → `{ email }` |
| `authRegister` | `POST /api/v1/auth/register` | pública, limite por endereço | `{ token, password }` → `{ account }` e o cookie |
| `resetCheck` | `POST /api/v1/auth/reset/check` | pública, limite por endereço | `{ token }` → `{ account: string }` (o rótulo da conta) |
| `authReset` | `POST /api/v1/auth/reset` | pública, limite por endereço | `{ token, password }` → `{ ok: true }` |
| `listInvites` | `GET /api/v1/invites` | `invites.manage` | → `{ items: Invite[] }` |
| `createInvite` | `POST /api/v1/invites` | `invites.manage` (+ `accounts.manage` para cargo que não é o Usuário) | `{ email, roleId? }` → `{ invite, token }` |
| `revokeInvite` | `DELETE /api/v1/invites/:id` | `invites.manage` | → `{ ok: true }` |
| `renewInvite` | `POST /api/v1/invites/:id/renew` | como `createInvite` | → `{ invite, token }` |
| `createResetLink` | `POST /api/v1/accounts/:id/reset-link` | `accounts.manage` + `requireAll` | → `{ token, expiresAt }` |
| `authProfile` | `PATCH /api/v1/auth/profile` | sessão | `{ displayName }` → `{ account }` |
| `listMySessions` | `GET /api/v1/auth/sessions` | sessão | → `{ items: MySession[] }` |
| `endMySession` | `DELETE /api/v1/auth/sessions/:id` | sessão | → `{ ok: true }` |

- **Resposta de token que não vale:** 404 `NOT_FOUND`, sempre a mesma mensagem: `INVITE_INVALID = 'Este convite não vale mais. Peça outro a quem te convidou.'` (texto do desenho) e `RESET_INVALID = 'Este link de redefinição não vale mais. Peça outro a quem administra o Friend Cine.'`. Vale para token desconhecido, malformado, vencido, usado, revogado, para o e-mail que virou conta, para a reconferência do cargo e para conta desligada. Senha fora da regra é 400 `VALIDATION`, que não diz nada sobre e-mails.
- **Tabela `account_tokens`** (modelo Prisma `AccountToken`): `id`; `kind` VARCHAR(16), `'invite'` ou `'reset'` (CHECK); `email` VARCHAR(254) nulo (minúsculo por CHECK; na redefinição, o e-mail da conta se houver); `account_id` nulo (redefinição; FK `ON DELETE CASCADE`); `role_id` nulo (convite; FK `ON DELETE SET NULL`); `token_hash` VARCHAR(64) único; `created_by` nulo (FK para `accounts`, `ON DELETE SET NULL`); `created_at`, `expires_at`; `used_at` e `revoked_at` nulos. Índices `account_tokens_email`, `account_tokens_account_id`, `account_tokens_role_id`, `account_tokens_created_by`. Relações nomeadas no Prisma: `AccountTokenAccount` e `AccountTokenCreatedBy`.
- **`accounts`:** `email` VARCHAR(254) nulo, único (`accounts_email_key`), CHECK de minúsculas `accounts_email_ck` (no MySQL `email COLLATE utf8mb4_bin = LOWER(email)`, como o `username`); `username` passa a nulo; CHECK `accounts_identity_ck` (`username IS NOT NULL OR email IS NOT NULL`). O e-mail aceito é só ASCII (`z.email()` do Zod 4.6.7 recusa `josé@x.com`, medido), então a collation `unicode_ci` do índice único não iguala dois e-mails diferentes depois do minúsculo.
- **Atividade:** a entidade `invite` entra (CHECK dos dois bancos e `ActivityEntity`); nenhuma ação nova. Criar convite: `('invite', 'create')`, resumo `Convite para "<email>" criado (<cargo>)`; gerar de novo: `('invite', 'create')`, `Convite para "<email>" gerado de novo`; revogar: `('invite', 'cancel')`, `Convite para "<email>" revogado`; usar (registrar): `('account', 'create')`, autor a conta nova, `Conta "<email>" criada pelo convite`; gerar link: `('account', 'update')`, `Link de redefinição gerado para a conta "<rótulo>"`; usar o link: `('account', 'update')`, autor a própria conta, `Senha da conta "<rótulo>" redefinida pelo link`. `before`/`after` nunca levam token nem hash (o `after` do convite é o `Invite` do contrato).
- **Rótulo da conta:** `accountLabel(a: { username: string | null; email: string | null }): string` em `packages/shared/src/domain/auth.ts` (o usuário, senão o e-mail). Todo resumo de atividade e toda tela que hoje mostra `username` passa a usá-lo.
- **Limite de tentativas:** um limitador só em `authRoutes`, passado às rotas de token. Login: chave `user:<usuário>` para usuário no formato, `email:<e-mail>` para e-mail válido, `user:?` para o resto; as quatro rotas de token contam erro na chave `ip:<endereço>` do login (espera até 60 s; acerto não a zera).
- **Corpo do login:** o campo continua `username` (evita mexer em 14 pontos que o chamam), passa a aceitar até 254 caracteres e significa "e-mail ou usuário".
- **Rotas públicas:** `PUBLIC_ROUTES` em `packages/shared/src/api/routes.ts` é a lista fechada, lida pela API (teste do mundo fechado), pela web (`apiCall` não trata 401 dessas como sessão perdida) e pelo simulado (guarda).
- **E-mail:** porta em `apps/api/src/mail/index.ts`; sem `MAIL_DRIVER` não há envio; `authMe` diz `mail: boolean`. Ver o afastamento 2 abaixo.

## Onde o desenho se contradiz ou se afasta do código (e como fica)

1. **Destino depois do login e o `server.read`.** O desenho manda contar os itens de `visibleNav` fora o painel. Mas o painel é a área de quem só tem `server.read` (o bloco de saúde; `nav.test.ts` afirma que `server.read` não abre item nenhum). Seguido à letra, essa conta perderia o painel. Fica: `hasAdminArea(conta)` = algum item além do painel **ou** `server.read`.
2. **"Enviar por e-mail" e o "Esqueci a senha" em formulário.** O desenho diz que, com o envio ligado, eles aparecem. Não há driver que ligue o envio nesta frente, e um e-mail mandado pelo servidor precisaria da origem do site, que hoje vem da aba de quem gera (a API não a conhece). Fica: a porta (interface, textos com teste, `MAIL_DRIVER` conferido na subida, `mail` no `authMe`) entra; o botão e o formulário não, porque não há estado em que apareceriam. Entram com o driver de SMTP, junto com a decisão de onde vem a origem do link. Custo: nenhum para quem usa hoje.
3. **"Rotas de autenticação" que a troca pendente deixa passar.** A tabela do desenho põe como públicas o login e as quatro rotas de token, e esquece `POST /auth/logout` e `POST /auth/password`, que hoje são abertas e precisam valer com a troca pendente. Ficam públicas (cada uma confere a sessão por dentro).
4. **Atividade "usar convite" sem ação nova.** O desenho diz que a atividade só ganha a entidade `invite`; não há ação "usar" nem "revogar". Fica o mapeamento da seção anterior.
5. **SQLite: recriar `accounts` com as chaves estrangeiras ligadas apaga as sessões.** O desenho diz só que a tabela é recriada. `DROP TABLE accounts` com `foreign_keys` ligado faz o `DELETE` implícito e dispara o `CASCADE` de `sessions`. Fica: a migração usa `PRAGMA defer_foreign_keys=ON; PRAGMA foreign_keys=OFF;` como a `0003`, e o teste liga as chaves antes de aplicar a `0011`.
6. **Caminho do backend que não existe.** Com o SPA servido, o curinga do estático casa com `/api/v1/qualquer-coisa`; com a guarda fechada por padrão, sem sessão a resposta passa a ser 401 (com sessão, segue 404 JSON). Fica assim, com teste.
7. **Link da sala com `#senha=` aberto sem sessão.** O desenho não diz; levar o fragmento na query do `next` mandaria a senha ao servidor. Fica: o `next` leva caminho e query; o fragmento continua fragmento no endereço do login e volta junto.
8. **Limite nas rotas de redefinição.** O desenho só fala de conferir e registrar o convite; as duas da redefinição ganham o mesmo limite por endereço.
9. **Estado do desenho.** O arquivo ainda diz "aguardando a aprovação do dono"; o pedido deste plano diz aprovado.

## Pontos de atenção da revisão

1. Link de sala com `#senha=` aberto por quem não tem sessão: depois do login a pessoa entra na sala sem digitar a senha, e a senha nunca vai na query. Teste: Task 3, `loginRedirect`.
2. E-mail com maiúsculas ou espaços no convite, no login e na troca de e-mail da conta vale como o minúsculo. Testes: Task 1, "e-mail normalizado…", "login por e-mail…", "pôr e trocar o e-mail…".
3. Convite aberto num aparelho com a sessão de outra conta: o registro abre a sessão da conta nova. Teste: Task 1, "registrar com a sessão de outra conta no cookie…"; a tela oferece "Sair e continuar" (Task 3).
4. Link antigo depois de "Gerar de novo" ou de convite novo para o mesmo e-mail dá a tela de inválido. Testes: Task 1, "convite novo para e-mail com convite pendente…", "gerar de novo…".
5. Quem convidou desligado, ou conta da redefinição desligada, entre gerar e usar o link: inválido. Testes: Task 1, "reconferência…", "link vencido, revogado ou de conta desligada…".

## Comandos (medidos neste retrato, Windows, SQLite)

- Um arquivo de teste: `npx vitest run apps/api/test/db.migracao-0010.test.ts` (rodou: `Tests 7 passed (7)`); da web, `npx vitest run apps/web/src/lib/admin/nav.test.ts` (rodou: `Tests 6 passed (6)`). Um teste: acrescente `-t "<começo do nome>"`.
- Tudo: `npm run check` (tsc + svelte-check + eslint + vitest). Rodou em 1b74c44: saída 0, svelte-check `972 FILES 0 ERRORS 0 WARNINGS`, vitest `Test Files 154 passed (154)`, `Tests 1758 passed | 4 skipped (1762)`. Ao fim de cada tarefa o esperado é saída 0, `0 ERRORS`, nenhum arquivo de teste falhando; o total cresce.
- Contrato hoje: `Object.keys(routes)` tem 83 rotas (`packages/shared/test/contracts.test.ts`, que passa).

---

### Task 1: API de convites, registro, redefinição e porta de e-mail

**Files:**
- Create: `apps/api/prisma/mysql/migrations/0011_convites/migration.sql`, `apps/api/prisma/sqlite/migrations/0011_convites/migration.sql`
- Create: `apps/api/src/auth/tokens.ts`, `apps/api/src/auth/register.ts`, `apps/api/src/admin/invites.ts`, `apps/api/src/mail/index.ts`
- Create: `apps/api/test/auth.convites.test.ts`, `apps/api/test/auth.registro.test.ts`, `apps/api/test/mail.test.ts`, `apps/api/test/db.migracao-0011.test.ts`
- Modify: `apps/api/prisma/schema.prisma`; `apps/api/prisma/sqlite/schema.prisma` (só por `npm run db:gerar`)
- Modify: `apps/api/src/auth/routes.ts` (login por e-mail, chaves do limite, `mail` no `authMe`, chama `registerRoutes`), `apps/api/src/auth/sessions.ts` (`email` no select e no contrato), `apps/api/src/admin/accounts.ts` (`email` no select, `updateAccount` com e-mail, `createResetLink`, `accountLabel` nos resumos, ordem com `email`), `apps/api/src/admin/sessions.ts` (`email` no select, `accountLabel`), `apps/api/src/app.ts` (`inviteRoutes`, `mailer`, `logStream`), `apps/api/src/config.ts` (`MAIL_DRIVER`), `apps/api/src/db/clonar.ts` (`account_tokens: 'accountToken'` em `DELEGATES`, antes de `sessions`, e em `SEM_LINHAS`)
- Modify (testes): `apps/api/test/auth.helpers.ts`, `auth.login.test.ts`, `admin.contas.test.ts`, `auth.rotas.test.ts`, `auth.seed.test.ts`, `db.clonar.test.ts`
- Modify: `packages/shared/src/domain/auth.ts`, `packages/shared/src/domain/enums.ts`, `packages/shared/src/api/routes.ts`, `packages/shared/test/admin.test.ts`, `packages/shared/test/contracts.test.ts`
- Modify (o mínimo da web para o check passar): `apps/web/src/lib/admin/permissions.ts`, `apps/web/src/lib/admin/nav.ts`, `apps/web/src/lib/admin/nav.test.ts`, `apps/web/src/lib/ui/Icon.svelte` (ícone `mail`), `apps/web/src/lib/atividade/activity-view.ts`, `apps/web/src/lib/auth/session.test.ts`, `apps/web/src/mocks/auth.ts`, `apps/web/src/mocks/auth.test.ts`, `apps/web/src/mocks/admin.ts`, `apps/web/src/mocks/handlers.ts`
- Modify: `docs/features/admin-e-login.md` (tabela de permissões, seções novas de convite, registro, redefinição e envio de e-mail), `.env.example` (`MAIL_DRIVER=` comentado, com a frase "vazio: não envia e-mail")

**Interfaces:**
- Consumes: o que já existe. `hashToken`, `createSession`, `readSession`, `revokeAccountSessions`, `loadAccount` (`auth/sessions.ts`); `hashPassword` (`auth/password.ts`); `requirePermission`, `requestAddress`, `setSessionCookie`, `actorOf` (`auth/guard.ts`); `createLimiter` (`auth/limiter.ts`); `requireAll` (`admin/accounts.ts`); `recordActivity` (`activity.ts`); `orConflict` (`catalog/conflict.ts`); `NewPasswordSchema`, `DisplayNameSchema` (shared); `accountSession` (`test/auth.helpers.ts`).
- Produces (shared, `domain/auth.ts`):
  - `PERMISSIONS` ganha `'invites.manage'` no fim (a 12ª).
  - `EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email())`.
  - `accountLabel(a: { username: string | null; email: string | null }): string`.
  - `SessionAccountSchema` e `AccountSchema`: `username: z.string().nullable()`, `email: z.string().nullable()`. `OpenSessionSchema.account`: `{ id, username: nullable, email: nullable, displayName }`.
  - `InviteStateSchema = z.enum(['pending', 'used', 'expired', 'revoked'])`.
  - `InviteSchema = { id, email, role: { id, slug, name } | null, invitedBy: string | null, state: InviteState, expiresAt, createdAt, usedAt: datetime | null, revokedAt: datetime | null }` (sem token).
  - `CreatedInviteSchema = { invite: InviteSchema, token: z.string() }`; `ResetLinkSchema = { token: z.string(), expiresAt: datetime }`.
  - `INVITE_INVALID`, `RESET_INVALID` (textos da seção de decisões).
- Produces (shared, `domain/enums.ts`): `ActivityEntity` ganha `'invite'`.
- Produces (shared, `api/routes.ts`): `inviteCheck`, `authRegister`, `resetCheck`, `authReset`, `listInvites`, `createInvite`, `revokeInvite`, `renewInvite`, `createResetLink` (caminhos e formas da tabela de decisões; `token` nos corpos é `z.string().min(1).max(256)`, `password` é `NewPasswordSchema`, `createInvite.body` é `{ email: EmailSchema, roleId: id.optional() }`); `authLogin.body.username` com `max(254)`; `authMe.response` = `{ account: SessionAccount | null, mail: z.boolean() }`; `updateAccount.body` ganha `email: EmailSchema` (opcional, só põe ou troca). O contrato passa de 83 para 92 rotas.
- Produces (API):
  - `auth/tokens.ts`: `INVITE_TTL_MS`, `RESET_TTL_MS`, `newToken(): { token: string; tokenHash: string }`, `findUsableToken(db, kind: 'invite' | 'reset', token: string): Promise<AccountTokenRow | null>` (nulo se não existe, venceu, foi usado ou revogado), `consumeToken(tx, id): Promise<boolean>` (atualização condicional `usedAt: null, revokedAt: null, expiresAt > agora` que precisa mudar exatamente uma linha).
  - `auth/register.ts`: `registerRoutes(app: FastifyInstance, limiter: Limiter): void` (as quatro rotas públicas, com `config: { open: true }` nesta tarefa: o nome `public` só nasce na Task 2).
  - `admin/invites.ts`: `inviteRoutes(app: FastifyInstance): void`.
  - `mail/index.ts`: `interface Mailer { send(m: { to: string; subject: string; text: string }): Promise<void> }`, `createMailer(config: Pick<Config, 'MAIL_DRIVER'>): Mailer | null` (vazio ou ausente: `null`; outro valor lança `MAIL_DRIVER "<valor>" ainda não existe: deixe vazio`), `inviteMail({ link, invitedBy }): { subject, text }`, `resetMail({ link }): { subject, text }`.
  - `app.ts`: `BuildAppOptions` ganha `mailer?: Mailer | null` (padrão `createMailer(config)`) e `logStream?: { write(msg: string): void }` (só para testes: vai em `logger.stream`); `app.mailer: Mailer | null` decorado.
  - `config.ts`: `MAIL_DRIVER: z.string().optional()`.
  - `test/auth.helpers.ts`: `AccountSessionOptions` ganha `email?: string` e `username?: string | null`.
- Produces (web, mínimo): item `{ href: '/admin/convites', label: 'Convites', icon: 'mail', permissions: ['invites.manage'] }` em `ADMIN_NAV`, logo depois de Contas (a tela chega na Task 4; até lá o endereço mostra a tela "em construção" de `[...resto]`); `PERMISSION_INFO['invites.manage'] = { label: 'Convites', text: 'Convidar pessoas por e-mail para o cargo Usuário (outro cargo pede também Contas e cargos) e revogar convites.' }`, no grupo "Servidor e contas"; em `mocks/handlers.ts`, `notSimulated()` (lança `Fail('INTERNAL', 'Ainda não simulado', 501)`) como implementação das 9 rotas novas, até a Task 5.

- [ ] **Step 1: Escreva os testes da migração** em `apps/api/test/db.migracao-0011.test.ts`, no molde de `db.migracao-0010.test.ts` (`ANTES` vai de `0001_inicial` a `0010_contas`). Antes de aplicar a `0011`, grava o estado de hoje: cargo 1 `admin` com `catalog.write`, conta 1 `admin` (só usuário, `password_hash` `'hash-antigo'`), uma sessão dela, uma configuração com `updated_by = 1` e uma atividade com `account_id = 1`. No SQLite, `PRAGMA foreign_keys = ON` **antes** de aplicar a `0011`.

```ts
it('a conta admin de antes (só usuário), a sessão, a configuração e a atividade dela sobrevivem', async () => {
  expect(await banco.all('SELECT id, username, email, password_hash FROM accounts')).toEqual([{ id: 1, username: 'admin', email: null, password_hash: 'hash-antigo' }]);
  expect(await contar('sessions')).toBe(1);
  expect(await banco.all('SELECT updated_by FROM settings')).toEqual([{ updated_by: 1 }]);
  expect(await banco.all("SELECT account_id FROM activity WHERE entity = 'session'")).toEqual([{ account_id: 1 }]);
  if (!MYSQL) expect(await banco.all('PRAGMA foreign_key_check')).toEqual([]);
});
it('conta só com e-mail grava; sem usuário nem e-mail, com e-mail maiúsculo ou repetido, é recusada', async () => {
  await banco.exec(conta("NULL, 'ana@x.com'"));
  await expect(banco.exec(conta('NULL, NULL'))).rejects.toThrow(/CHECK|CONSTRAINT/);
  await expect(banco.exec(conta("NULL, 'Bia@x.com'"))).rejects.toThrow(/CHECK|CONSTRAINT/);
  await expect(banco.exec(conta("NULL, 'ana@x.com'"))).rejects.toThrow(/UNIQUE|Duplicate/);
});
it('account_tokens: convite e redefinição gravam; tipo fora da lista e hash repetido são recusados', async () => { /* kind 'convite' → CHECK; token_hash igual → UNIQUE */ });
it('apagar a conta leva as redefinições dela e solta o "quem criou"; apagar o cargo solta o cargo do convite', async () => {
  // redefinição da conta 2 criada pela conta 1; convite com role_id 2 criado pela conta 1
  // DELETE conta 2 → nenhuma linha kind='reset'; DELETE conta 1 → created_by NULL; DELETE cargo 2 → role_id NULL
});
it('atividade aceita a entidade invite e recusa o resto', async () => {
  await banco.exec(atividade('invite', 'create', 'x'));
  await banco.exec(atividade('invite', 'cancel', 'x'));
  await expect(banco.exec(atividade('convite', 'create', 'x'))).rejects.toThrow(/CHECK|CONSTRAINT/);
});
it('cria os índices', async () => { /* accounts_email_key, account_tokens_email, account_tokens_account_id, account_tokens_role_id, account_tokens_created_by, account_tokens_token_hash_key */ });
```

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/api/test/db.migracao-0011.test.ts`. Expected (previsão, não medida: a migração não existe): todos falham no `beforeEach` por arquivo `0011_convites/migration.sql` inexistente.

- [ ] **Step 3: Escreva as duas migrações e o schema.** MySQL à mão, no molde da `0010` (cabeçalho em comentário dizendo o que muda): `ALTER TABLE accounts` (`username` nulo, `email`, índice único, os dois CHECK); `CREATE TABLE account_tokens` com o `DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` e os CHECK `account_tokens_kind_ck` (`kind COLLATE utf8mb4_bin IN ('invite','reset')`) e `account_tokens_email_ck`; as FKs com os nomes do Prisma (`account_tokens_account_id_fkey` etc.); `activity_entity_ck` trocado (DROP e ADD) com `'invite'` no fim da lista. SQLite: `PRAGMA defer_foreign_keys=ON; PRAGMA foreign_keys=OFF;` no começo e o inverso no fim (molde `0003_legendas_enviadas`); `accounts` recriada como `new_accounts` com a cópia das linhas e a volta da sequência (`sqlite_sequence`), o mesmo para `activity` com o CHECK novo; `account_tokens` criada. Schema Prisma: os campos e relações da seção de decisões; depois `npm run db:gerar` e `npm -w @friend-cine/api run db:cliente`.

- [ ] **Step 4: Rode e veja passar.** Run: `npx vitest run apps/api/test/db.migracao-0011.test.ts apps/api/test/db.migracao-0010.test.ts apps/api/test/db.test.ts`. Expected: todos passam (o `db.test.ts` confere o schema derivado).

- [ ] **Step 5: Escreva os testes de contrato** em `packages/shared/test/admin.test.ts` e `contracts.test.ts`:

```ts
it('caminhos e métodos dos convites e da redefinição', () => {
  expect([r('listInvites'), r('createInvite'), r('revokeInvite'), r('renewInvite'), r('createResetLink'), r('inviteCheck'), r('authRegister'), r('resetCheck'), r('authReset')]).toEqual([
    'GET /api/v1/invites', 'POST /api/v1/invites', 'DELETE /api/v1/invites/:id', 'POST /api/v1/invites/:id/renew', 'POST /api/v1/accounts/:id/reset-link',
    'POST /api/v1/auth/invite/check', 'POST /api/v1/auth/register', 'POST /api/v1/auth/reset/check', 'POST /api/v1/auth/reset',
  ]);
});
it('o convite listado não tem campo de token', () => {
  expect(Object.keys(routes.listInvites.response.shape.items.element.shape).sort()).toEqual(['createdAt', 'email', 'expiresAt', 'id', 'invitedBy', 'revokedAt', 'role', 'state', 'usedAt']);
});
it('e-mail: espaços e maiúsculas viram minúsculo; sem acento e até 254', () => {
  expect(EmailSchema.parse(' Ana@Exemplo.COM ')).toBe('ana@exemplo.com');
  for (const ruim of ['', 'ana', 'josé@x.com', `${'a'.repeat(250)}@x.com`]) expect(EmailSchema.safeParse(ruim).success, ruim).toBe(false);
});
it('rótulo da conta: o usuário, senão o e-mail', () => {
  expect(accountLabel({ username: 'admin', email: 'a@x.com' })).toBe('admin');
  expect(accountLabel({ username: null, email: 'a@x.com' })).toBe('a@x.com');
});
// contracts.test.ts, 'rotas': expect(Object.keys(routes)).toHaveLength(92);
```

- [ ] **Step 6: Escreva os testes da API** (molde de classe: `admin.contas.test.ts`, com `makeAuthApp` e `accountSession`).

`apps/api/test/auth.convites.test.ts`:

```ts
it('criar convite: devolve o token uma vez; a lista traz o pendente sem token nem hash; a atividade tem o e-mail e não o token', async () => {
  const res = await convidar(admin, { email: 'ana@x.com' });
  expect(res.statusCode).toBe(200);
  const { invite, token } = res.json();
  expect(invite).toMatchObject({ email: 'ana@x.com', state: 'pending', role: { slug: 'user' }, invitedBy: 'Dona' });
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const lista = await app.inject({ url: '/api/v1/invites', headers: admin.headers });
  const hash = (await db.accountToken.findFirstOrThrow()).tokenHash;
  for (const s of [token, hash]) expect(lista.body).not.toContain(s);
  const atividade = JSON.stringify(await db.activity.findMany({ where: { entity: 'invite' } }));
  expect(atividade).toContain('ana@x.com');
  for (const s of [token, hash]) expect(atividade).not.toContain(s);
});
it('e-mail normalizado: " Ana@X.com " vira ana@x.com; e-mail que já tem conta é 409', async () => {
  expect((await convidar(admin, { email: ' Ana@X.com ' })).json().invite.email).toBe('ana@x.com');
  await accountSession(app, db, { username: null, email: 'bia@x.com' });
  expect((await convidar(admin, { email: 'BIA@x.com' })).statusCode).toBe(409);
});
it('convite novo para e-mail com convite pendente revoga o anterior; o link antigo passa a dar a resposta de inválido', async () => {
  const antigo = (await convidar(admin, { email: 'ana@x.com' })).json().token;
  await convidar(admin, { email: 'ana@x.com' });
  expect(await conferir(antigo)).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: INVITE_INVALID } } });
});
it('revogar: vira revogado e o link dá a resposta de inválido; o que não está pendente é 409; o que não existe, 404', async () => { /* … */ });
it('gerar de novo: revoga o anterior, cria outro com o mesmo e-mail e cargo e devolve o token novo; convite usado é 409', async () => { /* … */ });
it('estados na lista: pendente, usado, vencido e revogado, do mais novo para o mais velho', async () => {
  // vencido: expiresAt no passado gravado direto no banco
  expect(lista.map((i) => i.state)).toEqual(['revoked', 'expired', 'used', 'pending']);
});
it('só invites.manage: convida para o Usuário (cargo omitido ou o id dele) e recebe 403 para outro cargo', async () => {
  const s = await accountSession(app, db, { permissions: ['invites.manage'] });
  expect((await convidar(s, { email: 'a@x.com' })).statusCode).toBe(200);
  expect((await convidar(s, { email: 'b@x.com', roleId: userRoleId })).statusCode).toBe(200);
  expect((await convidar(s, { email: 'c@x.com', roleId: curadoriaId })).statusCode).toBe(403);
});
it('invites.manage com accounts.manage não convida para cargo com permissão que não tem (403); a admin convida para qualquer cargo', async () => { /* … */ });
it('sem invites.manage (todas as outras), listar, criar, revogar e gerar de novo são 403', async () => {
  const s = await accountSession(app, db, { permissions: PERMISSIONS.filter((p) => p !== 'invites.manage') });
  // as quatro rotas → 403 FORBIDDEN
});
```

`apps/api/test/auth.registro.test.ts`:

```ts
it('conferir convite válido devolve só o e-mail', async () => {
  expect((await conferir(token)).body).toEqual({ email: 'ana@x.com' });
});
it('token desconhecido, malformado, vencido, usado e revogado dão a mesma resposta', async () => {
  const esperado = { status: 404, body: { error: { code: 'NOT_FOUND', message: INVITE_INVALID } } };
  for (const t of [desconhecido, 'x', vencido, usado, revogado]) {
    expect(await conferir(t), t).toEqual(esperado);
    expect(await registrar(t, 'senha-boa-123'), t).toEqual(esperado);
  }
});
it('registrar: conta com o e-mail do convite, nome antes do @ cortado em 32, cargo do convite, sem troca pendente; abre a sessão e marca o convite como usado', async () => {
  // convite para `${'n'.repeat(40)}@x.com`
  expect(res.json().account).toMatchObject({ email: `${'n'.repeat(40)}@x.com`, username: null, displayName: 'n'.repeat(32), role: { slug: 'user' }, permissions: [], mustChangePassword: false });
  expect(String(res.headers['set-cookie'])).toMatch(/^fc_session=/);
  expect((await db.accountToken.findFirstOrThrow()).usedAt).not.toBeNull();
  // atividade ('account', 'create') com o e-mail, autor a conta nova, sem token nem senha
});
it('dois registros simultâneos com o mesmo convite: um 200, o outro a resposta de inválido; uma conta só', async () => {
  const [a, b] = await Promise.all([registrar(token, 'senha-boa-123'), registrar(token, 'outra-senha-456')]);
  expect([a.status, b.status].sort()).toEqual([200, 404]);
  expect(await db.account.count({ where: { email: 'ana@x.com' } })).toBe(1);
});
it('e-mail que virou conta no meio do caminho: mesma resposta de inválido e nenhuma conta nova', async () => {
  // depois de convidar, outra conta recebe o e-mail direto no banco
});
it('reconferência: cargo do convite ganhou permissão que quem convidou não tem → inválido; quem convidou desligado → inválido', async () => {
  // quem convida: cargo com invites.manage, accounts.manage e catalog.write; convite para um cargo com catalog.write
  // o cargo do convite ganha queue.manage → registrar dá INVITE_INVALID; outro convite, quem convidou desligado → INVITE_INVALID
});
it('senha curta ou "admin" é 400 VALIDATION e o convite continua pendente', async () => { /* … */ });
it('limite por endereço: depois de 6 tokens errados do mesmo endereço, espera (429) mesmo com o token certo; outro endereço registra', async () => {
  // remoteAddress fixo nos 6 erros; o 7º, com o token certo, → 429; com outro remoteAddress → 200
});
it('registrar com a sessão de outra conta no cookie: a sessão nova é da conta criada', async () => {
  // registrar mandando admin.headers; o cookie da resposta → authMe devolve a conta nova
});
it('gerar link de redefinição: accounts.manage e requireAll; a própria conta é 409; devolve o token e 24 h de validade; atividade sem token', async () => {
  expect(res.json().token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(new Date(res.json().expiresAt).getTime() - Date.now()).toBeGreaterThan(RESET_TTL_MS - 60_000);
  // sem accounts.manage → 403; conta de cargo com permissão que quem pede não tem → 403; a própria → 409
});
it('usar o link: troca a senha, desliga a troca pendente, encerra todas as sessões da conta e consome o link', async () => {
  expect((await redefinir(token, 'senha-nova-123')).status).toBe(200);
  expect(await db.session.count({ where: { accountId: bia.accountId, revokedAt: null } })).toBe(0);
  // login com a senha nova → 200 e mustChangePassword false; o mesmo token de novo → RESET_INVALID
});
it('link vencido, revogado (gerou outro) ou de conta desligada dão a mesma resposta de inválido', async () => { /* RESET_INVALID nos três */ });
it('conferir link válido devolve o rótulo da conta', async () => {
  expect((await conferirLink(token)).body).toEqual({ account: 'bia' }); // e o e-mail, para conta sem usuário
});
it('nenhum token de convite ou de redefinição aparece no log (nível trace) do fluxo inteiro', async () => {
  // makeAuthApp com LOG_LEVEL 'trace' e logStream que junta as linhas; convidar, conferir, registrar (certo e errado), gerar link, conferir, redefinir
  for (const t of tokens) expect(log).not.toContain(t);
});
```

`apps/api/test/auth.login.test.ts` (somam aos de hoje):

```ts
it('login por e-mail: maiúsculas e espaços valem; e-mail sem conta e senha errada dão a mesma resposta', async () => {
  expect((await login(' ANA@x.com ', TEST_PASSWORD)).statusCode).toBe(200);
  const errada = await login('ana@x.com', 'errada');
  expect((await login('ninguem@x.com', 'errada')).json()).toEqual(errada.json());
});
it('limite por e-mail: seis erros em ana@x.com travam ana@x.com e ANA@X.COM, não bia@x.com', async () => {
  // cada tentativa de um remoteAddress diferente (a chave do endereço não entra)
  expect((await login('ANA@X.COM', TEST_PASSWORD, { remoteAddress: '10.0.0.99' })).statusCode).toBe(429);
  expect((await login('bia@x.com', 'errada', { remoteAddress: '10.0.0.98' })).statusCode).toBe(401);
  expect((await login('bia@x.com', TEST_PASSWORD, { remoteAddress: '10.0.0.97' })).statusCode).toBe(200);
});
it('login por usuário segue valendo para a conta sem e-mail', async () => { /* nasce verde; a mutação "procurar sempre por e-mail" o derruba */ });
```

`apps/api/test/mail.test.ts`:

```ts
it('sem MAIL_DRIVER não há envio: createMailer devolve null e /auth/me diz mail: false', async () => {
  expect(createMailer({})).toBeNull();
  expect(createMailer({ MAIL_DRIVER: '' })).toBeNull();
  expect((await app.inject({ url: '/api/v1/auth/me' })).json()).toEqual({ account: null, mail: false });
});
it('MAIL_DRIVER desconhecido recusa a subida com a mensagem', () => {
  expect(() => createMailer({ MAIL_DRIVER: 'smtp' })).toThrow('MAIL_DRIVER "smtp" ainda não existe: deixe vazio');
});
it('com um envio injetado, /auth/me diz mail: true', async () => { /* buildApp({ …, mailer: { send: vi.fn() } }) */ });
it('textos do convite e da redefinição: assunto e corpo em português, com o link e a validade', () => {
  const c = inviteMail({ link: 'http://h/convite#t', invitedBy: 'Dona' });
  expect(c.subject).toBe('Convite para o Friend Cine');
  expect(c.text).toContain('http://h/convite#t');
  expect(c.text).toContain('Dona');
  expect(c.text).toContain('7 dias');
  const r = resetMail({ link: 'http://h/redefinir#t' });
  expect(r.subject).toBe('Redefinição de senha do Friend Cine');
  expect(r.text).toContain('24 horas');
});
```

`apps/api/test/admin.contas.test.ts` (somam):

```ts
it('pôr e trocar o e-mail de uma conta: normalizado; repetido é 409; a lista mostra', async () => {
  expect((await patch(bia, { email: ' Bia@X.com ' })).json().email).toBe('bia@x.com');
  expect((await patch(caio, { email: 'bia@x.com' })).statusCode).toBe(409);
});
it('conta sem usuário aparece pelo e-mail nos resumos da atividade', async () => {
  // repor a senha de uma conta só com e-mail → summary 'Senha da conta "ana@x.com" reposta'
});
```

Em `auth.rotas.test.ts`, a tabela "cada rota com a permissão do desenho" ganha `'GET /api/v1/invites': 'invites.manage'`, `'POST /api/v1/invites': 'invites.manage'`, `'DELETE /api/v1/invites/:id': 'invites.manage'`, `'POST /api/v1/invites/:id/renew': 'invites.manage'`, `'POST /api/v1/accounts/:id/reset-link': 'accounts.manage'`; a lista "as abertas que não são de leitura" ganha as quatro rotas `POST /api/v1/auth/invite/check`, `/register`, `/reset/check`, `/reset`. Em `auth.seed.test.ts`, "o admin ganha a permissão que faltar" afirma `invites.manage` no cargo admin depois de `ensureDefaults`. Em `db.clonar.test.ts`, "trazer leva contas, cargos e configurações, mas não as sessões" afirma `account_tokens` com 0 linhas (roda só no MariaDB).

- [ ] **Step 7: Rode e veja falhar.** Run: `npx vitest run apps/api/test/auth.convites.test.ts apps/api/test/auth.registro.test.ts apps/api/test/mail.test.ts apps/api/test/auth.login.test.ts apps/api/test/admin.contas.test.ts packages/shared/test`. Expected (previsão, não medida): os novos falham por rota inexistente (404 do Fastify), por nome que não existe no shared (`EmailSchema`, `accountLabel`, `INVITE_INVALID`) ou por `createMailer` ausente; nasce verde só "login por usuário segue valendo…".

- [ ] **Step 8: Implemente**, nos arquivos e com os nomes da seção **Interfaces**:
  - `createInvite`: e-mail com conta → 409 `Já existe uma conta com esse e-mail`; cargo omitido → o de slug `user`; cargo com slug diferente de `user` pede `accounts.manage` (403 `Convidar para outro cargo pede também a permissão de contas e cargos`); qualquer cargo passa por `requireAll(req, cargo.permissions)`; numa transação: revoga o pendente do mesmo e-mail, cria o novo, grava a atividade.
  - `renewInvite`: usado → 409 `Este convite já foi usado`; e-mail com conta → 409; mesma regra de cargo; revoga o anterior se pendente e cria outro com o mesmo e-mail e cargo.
  - `revokeInvite`: inexistente → 404; não pendente → 409 `Este convite não está pendente`.
  - `authRegister`: o scrypt fora da transação; dentro, reconfere (quem convidou existe e está ligado; as permissões do cargo do convite estão todas no cargo atual de quem convidou), `consumeToken` (falso → inválido), cria a conta (`email`, `username: null`, `displayName` = parte antes do `@` cortada em 32, cargo do convite, `mustChangePassword: false`), grava a atividade; e-mail repetido (`isUniqueViolation`) vira a resposta de inválido. Depois abre a sessão e grava o cookie, como o login.
  - `createResetLink`: a própria conta → 409 `Para a sua conta, use "Trocar senha"`; `requireAll` com o cargo da conta; revoga os links pendentes da conta antes de criar.
  - `authReset`: link válido de conta ligada; troca o hash, `mustChangePassword: false`, consome o link e revoga os outros pendentes da conta, `revokeAccountSessions(db, id)`, atividade.
  - Login: com `@`, `EmailSchema.safeParse` e procura por `email`; sem, a regra de hoje; o `dummy` do scrypt vale para os dois.
  - Toda falha das quatro rotas de token chama `limiter.fail('ip:<endereço>')`; antes do trabalho, `waitMs`/`reserve`/`release` como no login.
  - Nenhum `select` de listagem traz `tokenHash`; o `Invite` da resposta sai por um mapeador que nunca recebe o hash.

- [ ] **Step 9: Ajuste o mínimo da web** para o `svelte-check` e os testes da web: `email: null` nos objetos de conta e de sessão de `session.test.ts`, `nav.test.ts`, `mocks/auth.ts` e `mocks/admin.ts` (a ordem da lista simulada por `accountLabel`); `mocks/auth.ts` `me()` devolve `{ account, mail: false }` e `mocks/auth.test.ts` passa a esperar `{ account: null, mail: false }`; `invite: 'convite'` (artigo `'o'`) em `activity-view.ts`; a permissão, o item da navegação e o ícone `mail` (traço `M4 6.5h16v11H4v-11ZM4 7l8 6 8-6`); `nav.test.ts` "todas as permissões veem todos os itens" com `'Convites'` depois de `'Contas'`; as 9 rotas novas com `notSimulated` em `mocks/handlers.ts`.

- [ ] **Step 10: Rode e veja passar.** Run: o comando do Step 7, depois `npm run check`. Expected: todos os arquivos passam; `npm run check` com saída 0.

- [ ] **Step 11: Documente** em `docs/features/admin-e-login.md`: `invites.manage` na tabela de permissões; seções "Convites", "Registro", "Redefinição de senha" e "Envio de e-mail" (o que a API faz, as respostas de inválido, as validades, o que vai para a atividade, que o token sai uma vez só). A seção "O que ainda não existe" deixa de citar o cadastro.

- [ ] **Step 12: Commit.** Confira `git status --short` (nada de `CLAUDE.md`, `.claude`, `AGENTS.md`, `.agents`, `.superpowers`, `.impeccable`, `.env*` além de `.env.example`) e `git ls-files --eol` dos arquivos novos depois do add.

```bash
git add -- apps/api/prisma apps/api/src/auth apps/api/src/admin apps/api/src/mail apps/api/src/app.ts apps/api/src/config.ts apps/api/src/db/clonar.ts \
  apps/api/test/auth.convites.test.ts apps/api/test/auth.registro.test.ts apps/api/test/mail.test.ts apps/api/test/db.migracao-0011.test.ts \
  apps/api/test/auth.helpers.ts apps/api/test/auth.login.test.ts apps/api/test/admin.contas.test.ts apps/api/test/auth.rotas.test.ts apps/api/test/auth.seed.test.ts apps/api/test/db.clonar.test.ts \
  packages/shared/src packages/shared/test apps/web/src/lib/admin/permissions.ts apps/web/src/lib/admin/nav.ts apps/web/src/lib/admin/nav.test.ts apps/web/src/lib/ui/Icon.svelte \
  apps/web/src/lib/atividade/activity-view.ts apps/web/src/lib/auth/session.test.ts apps/web/src/mocks/auth.ts apps/web/src/mocks/auth.test.ts apps/web/src/mocks/admin.ts apps/web/src/mocks/handlers.ts \
  docs/features/admin-e-login.md .env.example
git commit -m "feat(api): convites, registro, redefinição por link e porta de e-mail"
```

---

### Task 2: API com o site atrás do login (guarda, sockets e mundo fechado)

**Files:**
- Modify: `apps/api/src/auth/guard.ts` (`config.public`, `requireSession`, conferência por pedido, `actorOf` só com a conta, sem o `onRoute` que recusava escrita sem declaração, cookie lido também em `/images`, `isBackendPath` mudado para cá), `apps/api/src/app.ts` (importa `isBackendPath`), `apps/api/src/actor.ts` (fica só a interface `Actor`), `apps/api/src/socket.ts` (`guardNamespace`), `apps/api/src/rooms/socket.ts` (nome da conta), `apps/api/src/rooms/routes.ts` (sessão e `actorOf`), `apps/api/src/auth/routes.ts` e `apps/api/src/auth/register.ts` (`open` → `public`), `apps/api/src/routes/health.ts` (`public`), `apps/api/src/media/plugin.ts` (os dois `master.m3u8` públicos; o estático de `/media` registrado num plugin filho cujo `onRoute` marca `public`), `apps/api/src/catalog/images.ts` (`Cache-Control: private, max-age=31536000, immutable`), `apps/api/src/uploads/tus.ts` (sem `open`: a guarda global pede a sessão, a permissão continua por dentro)
- Modify: `packages/shared/src/api/routes.ts` (`PUBLIC_ROUTES`), `packages/shared/src/socket/events.ts` (`room:join` sem `nickname`), `packages/shared/test/contracts.test.ts`
- Modify (testes): `apps/api/test/auth.rotas.test.ts`, `auth.guard.test.ts`, `app.test.ts`, `catalog/images.test.ts`, `catalog/uploads.test.ts`, `rooms.socket.test.ts`, `rooms.routes.test.ts`, `rooms.next.test.ts`, `rooms.helpers.ts`, `server.test.ts`, `smoke.test.ts`, e todo teste de API que lê sem sessão (abaixo)
- Modify: `docs/features/admin-e-login.md` (seção "A guarda"), `docs/features/api-catalogo.md`, `docs/features/api-servidor.md`, `docs/features/torrent.md` (as frases do `x-actor` e de "aberta")

**Interfaces:**
- Consumes (Task 1): as rotas públicas de token registradas com `config: { open: true }` em `auth/register.ts`; `app.mailer`; `SessionAccount.email`.
- Produces:
  - `FastifyContextConfig.public?: true` (substitui `open`). Toda rota sem `public` pede sessão; com `permission`, sessão e permissão.
  - `guard.ts`: `requireSession(req: { account: ReadSession | null }): ReadSession` (sem conta → 401 `UNAUTHORIZED` `Entre com a sua conta`; troca pendente → 403 `FORBIDDEN` `Troque a senha antes de continuar`); `requirePermission` passa a chamá-la; `actorOf(req): Actor` = a conta (`requireSession`); `isBackendPath(url: string): boolean`.
  - Pedido público, conferido em cada pedido no `onRequest`: `config.public === true`; ou `req.is404`; ou método de leitura em caminho que não é do backend (os arquivos do site e a resposta do SPA). A conferência de `Origin` das escritas vale antes, para todas.
  - `PUBLIC_ROUTES = ['health', 'authMe', 'authLogin', 'authLogout', 'authPassword', 'inviteCheck', 'authRegister', 'resetCheck', 'authReset'] as const satisfies readonly (keyof typeof routes)[]`.
  - `socket.ts`: `guardNamespace(app: FastifyInstance, ns: Namespace, permission?: Permission): void` (no aperto de mão: `Origin` de outro host → `FORBIDDEN`; `requireSession` ou `requirePermission`; guarda `socket.data.token` e `socket.data.account`; a cada `SOCKET_RECHECK_MS` relê a sessão e derruba com `socket.disconnect(true)` se não vale mais). `attachSocket` a usa em `/rooms` (sem permissão) e `/jobs` (`queue.manage`).
  - `room:join` = `{ roomId, ownerKey?, password? }`; o membro entra com `socket.data.account.displayName`.
  - O cabeçalho `x-actor` deixa de ser lido pela API. Os exports `ACTOR_HEADER`, `ActorSchema`, `encodeActor`, `decodeActor` continuam no shared até a Task 3 (a web ainda os usa).

- [ ] **Step 1: Reescreva os testes do mundo fechado** em `apps/api/test/auth.rotas.test.ts`: `LEITURAS_ABERTAS` sai, entra `PUBLICAS`; a coleta passa a ler `config.public`.

```ts
const PUBLICAS = [
  ...PUBLIC_ROUTES.flatMap((n) => (routes[n].method === 'GET' ? [`GET ${routes[n].path}`, `HEAD ${routes[n].path}`] : [`${routes[n].method} ${routes[n].path}`])),
  'GET /api/v1/playables/:id/master.m3u8', 'HEAD /api/v1/playables/:id/master.m3u8',
  'GET /api/v1/playables/:id/sources/:sourceId/master.m3u8', 'HEAD /api/v1/playables/:id/sources/:sourceId/master.m3u8',
  'GET /media/*', 'HEAD /media/*',
];
it('as públicas são só as da lista fechada: PUBLIC_ROUTES, os dois master.m3u8 e /media/*', () => {
  expect([...rotas()].filter(([, r]) => r.public).map(([k]) => k).sort()).toEqual([...PUBLICAS].sort());
});
it('toda rota que não é pública: sem sessão é 401 UNAUTHORIZED, leitura e escrita', async () => {
  // para cada rota coletada sem public (HEAD inclusive, e o ALL /uploads como POST), inject sem cookie → 401 e code UNAUTHORIZED
});
it('com a sessão de uma conta sem permissão nenhuma, as leituras do catálogo e das salas respondem 200', async () => {
  const s = await accountSession(app, db, { permissions: [] });
  for (const url of ['/api/v1/titles', '/api/v1/categories', '/api/v1/genres', '/api/v1/tags', '/api/v1/collections', '/api/v1/rooms'])
    expect((await app.inject({ url, headers: s.headers })).statusCode, url).toBe(200);
});
it('/media/* e o master seguem abertos sem sessão', async () => {
  // GET /media/nada.ts e GET /api/v1/playables/999/master.m3u8 sem cookie → 404, nunca 401 (nasce verde; a mutação "tirar public do master" o derruba)
});
it('troca de senha pendente barra a leitura do catálogo (403) e deixa as públicas', async () => {
  const s = await accountSession(app, db, { mustChangePassword: true });
  expect((await app.inject({ url: '/api/v1/titles', headers: s.headers })).statusCode).toBe(403);
  expect((await app.inject({ url: '/api/v1/auth/me', headers: s.headers })).statusCode).toBe(200);
});
```

O teste "toda rota que não é de leitura declara permission ou open" e "as abertas que não são de leitura…" saem (o padrão fechado os substitui); "cada rota com a permissão do desenho" e "cada rota guardada: sem sessão → 401; …" ficam como estão.

No mesmo arquivo, `describe('socket das salas (/rooms)')`, no molde do `describe('socket da fila (/jobs)')`:

```ts
it('sem sessão recusa; troca pendente recusa; Origin de outro host recusa; com sessão conecta', async () => {
  expect(await abrir('/rooms')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  expect(await abrir('/rooms', (await accountSession(app, db, { mustChangePassword: true })).cookie)).toEqual({ ok: false, code: 'FORBIDDEN' });
  expect(await abrir('/rooms', (await accountSession(app, db, { permissions: [] })).cookie, { origin: 'http://outro.site' })).toEqual({ ok: false, code: 'FORBIDDEN' });
  expect(await abrir('/rooms', (await accountSession(app, db, { permissions: [] })).cookie)).toEqual({ ok: true });
});
it('sessão encerrada depois de conectar: a conferência seguinte derruba a conexão da sala', async () => { /* molde do teste de /jobs com vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }) */ });
```

- [ ] **Step 2: Escreva os demais testes.**

`auth.guard.test.ts` (as rotas de teste trocam `open` por `public`):

```ts
it('rota sem declaração pede sessão, na leitura e na escrita', async () => { /* GET e POST sem cookie → 401 */ });
it('rota pública não pede sessão; escrita pública com Origin de outro host é 403', async () => { /* … */ });
it('actorOf: quem fez é sempre a conta da sessão', async () => { /* com sessão → { name: displayName, accountId }; o cabeçalho x-actor é ignorado */ });
```

`app.test.ts` (com `fixture-web`):

```ts
it('arquivos do site abertos sem sessão: / e /qualquer-rota devolvem o index.html', async () => { /* 200 e text/html */ });
it('caminho do backend que não existe: 401 sem sessão, 404 JSON com sessão', async () => { /* /api/v1/nada */ });
```

O teste `requireActor` sai; "socket.io conecta em /rooms" passa a mandar o cookie de `accountSession`.

`catalog/images.test.ts`:

```ts
it('imagem sem sessão é 401; com sessão sai com Cache-Control privado', async () => {
  expect((await app.inject({ url })).statusCode).toBe(401);
  expect((await app.inject({ url, headers: actorHeaders })).headers['cache-control']).toBe('private, max-age=31536000, immutable');
});
```

`rooms.socket.test.ts`: `client()` passa a abrir com o cookie de `accountSession(ctx.app, ctx.db, { displayName })`; os `room:join` perdem `nickname`. Novo:

```ts
it('o nome do membro vem da conta, não do pedido', async () => {
  const a = await client('Ana');
  a.socket.emit('room:join', { roomId, nickname: 'Outro Nome' });
  expect((await a.take('room:welcome')).members.map((m: any) => m.nickname)).toEqual(['Ana']);
});
```

`rooms.routes.test.ts`: criar e encerrar sala mandam a sessão; a atividade da sala grava `accountId` da conta; sem sessão → 401.

`packages/shared/test/contracts.test.ts`: `room:join` aceita `{ roomId: 'r1', ownerKey: 'k' }`, e um `nickname` mandado não sai no `data` (o Zod tira chave desconhecida); `PUBLIC_ROUTES` só tem nomes de `routes` e nenhum deles tem rota com `permission`.

- [ ] **Step 3: Rode e veja falhar.** Run: `npx vitest run apps/api/test/auth.rotas.test.ts apps/api/test/auth.guard.test.ts apps/api/test/app.test.ts apps/api/test/catalog/images.test.ts apps/api/test/rooms.socket.test.ts apps/api/test/rooms.routes.test.ts packages/shared/test/contracts.test.ts`. Expected (previsão, não medida): falham os de `public` (a chave não existe), os de 401 em leitura, o do `Cache-Control`, os do socket sem sessão e o do nome da conta; nascem verdes "/media/* e o master seguem abertos" e "troca pendente… deixa as públicas" na parte do `me`.

- [ ] **Step 4: Implemente** os nomes da seção **Interfaces**. Ordem no `onRequest`: lê o cookie (todo caminho, menos `/media/`), conta em `req.account`, renova o cookie; `Origin` de outro host numa escrita → 403; público → segue; `permission` → `requirePermission`; senão `requireSession`. Em `rooms/routes.ts`, `actorOf(req)` no lugar do `requireActor` e sem `config.open`. Em `rooms/socket.ts`, `rooms.join(roomId, socket.id, (socket.data.account as ReadSession).displayName, …)`.

- [ ] **Step 5: Leve a sessão aos testes de hoje que leem sem ela.** Rode `npx vitest run apps/api` e, a cada 401 de leitura, mande `headers: actorHeaders` (ou o cookie do ajudante do arquivo). Não afrouxe a guarda para teste. Candidatos (medido: arquivos com `inject(` e sem `accountSession`/`adminSession`): `catalog/colecoes-aninhadas`, `delete`, `images`, `incoming-identify`, `incoming-torrent`, `incoming`, `similar`, `titles`, `tmdb-completar`, `tmdb-dados`, `tmdb-pessoas`, `tmdb-sync`, `tmdb-trailer`; `media/pipeline`, `playable`, `refresh-thumbnails`, `restos`, `stale`, `subtitles-upload`; `rooms.next`, `rooms.routes`, `rooms.socket`, `smoke`; `torrent/delivery`, `loose` (25 arquivos; vários já recebem `actorHeaders` do `makeApp` e só não o mandam nas leituras). Os que mandavam `x-actor` (`app.test`, `auth.guard.test`, `catalog/uploads.test`, `rooms.routes.test`, `rooms.socket.test`, `server.test`) deixam de mandá-lo.

- [ ] **Step 6: Rode e veja passar.** Run: o comando do Step 3, depois `npm run check`. Expected: saída 0.

- [ ] **Step 7: Confira as buscas** (rodadas no retrato; os nomes que o plano cria não casam com elas):
  - `grep -rnw "requireActor" apps/api/src apps/api/test --include=*.ts` → hoje 9 linhas; depois → nada.
  - `grep -rnE "config: \{ open: true|open\?: true" apps/api/src apps/api/test --include=*.ts` → hoje 12 linhas (16 depois da Task 1); depois → nada.
  - `grep -rn "LEITURAS_ABERTAS" apps/api/test` → hoje 2; depois → nada.
  - `grep -rnw "nickname" apps/api/src/rooms/socket.ts packages/shared/src/socket/events.ts` → hoje 3; depois → nada.

- [ ] **Step 8: Documente**: em `docs/features/admin-e-login.md`, "A guarda" diz o padrão fechado, a lista das públicas (com `PUBLIC_ROUTES`), `/media` e o master abertos até a frente da mídia, `/images` com sessão, a troca pendente nos pedidos e nos dois sockets; em `api-catalogo.md`, `api-servidor.md` e `torrent.md`, as frases que pedem `x-actor` ou dizem "aberta"/"o site não tem login" passam a dizer sessão e conta.

- [ ] **Step 9: Commit.**

```bash
git add -- apps/api/src apps/api/test packages/shared/src packages/shared/test docs/features/admin-e-login.md docs/features/api-catalogo.md docs/features/api-servidor.md docs/features/torrent.md
git commit -m "feat(api): site atrás do login, com a guarda fechada por padrão e os dois sockets"
```

---

### Task 3: Web com login por e-mail, registro, redefinição, página da conta e fim do apelido

**Files:**
- Create: `apps/api/src/auth/me.ts`, `apps/api/test/auth.conta.test.ts`
- Modify: `apps/api/src/app.ts` (registra `meRoutes`)
- Modify: `packages/shared/src/domain/auth.ts` (`MySessionSchema`), `packages/shared/src/api/routes.ts` (`authProfile`, `listMySessions`, `endMySession`; saem `ACTOR_HEADER`, `ActorSchema`, `encodeActor`, `decodeActor`), `packages/shared/test/contracts.test.ts` (92 → 95 rotas; sai a parte do apelido de "erro e apelido"); Delete: `packages/shared/test/actor.test.ts`
- Create: `apps/web/src/routes/convite/+page.svelte`, `apps/web/src/routes/redefinir/+page.svelte`, `apps/web/src/routes/conta/+page.svelte`
- Modify: `apps/web/src/lib/auth/actor.ts` (fica `account` e `hasPermission`), `apps/web/src/lib/auth/session.ts`, `apps/web/src/lib/auth/session.test.ts`, `apps/web/src/lib/admin/nav.ts`, `apps/web/src/lib/admin/nav.test.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/api.test.ts`, `apps/web/src/lib/editor/upload.ts`, `apps/web/src/lib/editor/upload.test.ts`, `apps/web/src/lib/sync/room-sync.ts`, `apps/web/src/lib/sync/room-sync.test.ts`, `apps/web/src/lib/titulo/WatchTogether.svelte`, `apps/web/src/routes/+layout.svelte`, `apps/web/src/routes/admin/+layout.svelte`, `apps/web/src/routes/login/+page.svelte`, `apps/web/src/routes/login/senha/+page.svelte`, `apps/web/src/routes/sala/[id]/+page.svelte`, `apps/web/src/mocks/handlers.ts` (autor do simulado vem de `mockAuth`; `notSimulated` nas 3 rotas novas)
- Delete: `apps/web/src/lib/nickname.ts`, `apps/web/src/lib/nickname.test.ts`, `apps/web/src/lib/ui/NicknameGate.svelte`
- Modify: `docs/features/web-telas.md` (regras comuns sem apelido; `/login`; telas novas `/convite`, `/redefinir`, `/conta`; cabeçalho)

**Interfaces:**
- Consumes (Task 1): `inviteCheck`, `authRegister`, `resetCheck`, `authReset`, `INVITE_INVALID`, `RESET_INVALID`, `accountLabel`, `SessionAccount.email`, o item Convites do `ADMIN_NAV`. (Task 2): `PUBLIC_ROUTES`; `room:join` sem `nickname`; a API não lê mais `x-actor`; `/images` pede sessão.
- Produces (API e shared):
  - `MySessionSchema = OpenSessionSchema.omit({ account: true })`.
  - `authProfile`: `PATCH /api/v1/auth/profile`, corpo `{ displayName: DisplayNameSchema }`, resposta `{ account: SessionAccount }`; atividade `('account', 'update')`, `Conta "<rótulo>" editada`.
  - `listMySessions`: `GET /api/v1/auth/sessions`, `{ items: MySession[] }` (só as abertas da conta, a mais recente primeiro, `current` na de quem pede).
  - `endMySession`: `DELETE /api/v1/auth/sessions/:id`, `{ ok: true }`; a atual → 409 `Para esta sessão, use "Sair"`; de outra conta, encerrada ou inexistente → 404 `Sessão não encontrada`.
  - `auth/me.ts`: `meRoutes(app: FastifyInstance): void`. As três pedem sessão (sem `public`).
- Produces (web):
  - `lib/auth/session.ts`: `safeNext(raw: string | null | undefined): string | null` (caminho do próprio site: começa com `/`, não com `//` nem `/\`, e não é `/login`, `/convite` nem `/redefinir`); `homeFor(a: SessionAccount): '/admin' | '/'` (`hasAdminArea` → `/admin`); `loginRedirect(url: URL): string` = `/login?next=<encodeURIComponent(pathname + search)>` + `url.hash`; `isAuthPage(path: string): boolean` (`/login`, `/convite`, `/redefinir` e o que vem abaixo de `/login`); `isBare(path: string): boolean` = `isAuthPage(path)` ou `/admin` e abaixo. `login(username, password)` continua com o campo `username` do contrato.
  - `lib/admin/nav.ts`: `hasAdminArea(a: SessionAccount | null | undefined): boolean` = algum item de `visibleNav(a)` além do painel, ou `server.read` (afastamento 1).
  - `createRoomSync` continua recebendo `nickname` (o simulado o usa para "você"); a versão real não o manda mais no `room:join`.

- [ ] **Step 1: Escreva os testes da API da conta** em `apps/api/test/auth.conta.test.ts` (molde `admin.sessoes.test.ts`):

```ts
it('trocar o nome de exibição: responde a conta nova e grava a atividade', async () => {
  expect((await app.inject({ method: 'PATCH', url: '/api/v1/auth/profile', headers: ana.headers, payload: { displayName: ' Ana Lúcia ' } })).json().account.displayName).toBe('Ana Lúcia');
});
it('listar as próprias sessões: só as abertas da conta, sem token nem hash, com a atual marcada', async () => { /* a de outra conta não aparece; o corpo não contém tokens nem hashes */ });
it('encerrar outra sessão própria deixa de valer; a atual é 409; a de outra conta é 404', async () => { /* … */ });
it('troca de senha pendente barra as três rotas (403)', async () => { /* … */ });
```

- [ ] **Step 2: Escreva os testes da web.**

`lib/auth/session.test.ts` (sai o teste do apelido; o `conta()` já tem `email` desde a Task 1):

```ts
it('safeNext: só caminho do próprio site, fora das telas de entrada', () => {
  expect(safeNext('/salas')).toBe('/salas');
  expect(safeNext('/sala/abc?x=1')).toBe('/sala/abc?x=1');
  for (const ruim of [null, undefined, '', 'salas', '//mal.site', '/\\mal.site', 'https://mal.site', '/login', '/login/senha?next=/x', '/convite', '/redefinir'])
    expect(safeNext(ruim), String(ruim)).toBeNull();
});
it('homeFor: quem tem área do /admin vai para lá; quem só tem conta, para o Início', () => {
  expect(homeFor(conta({ permissions: [] }))).toBe('/');
  expect(homeFor(conta({ permissions: ['invites.manage'] }))).toBe('/admin');
  expect(homeFor(conta({ permissions: ['server.read'] }))).toBe('/admin');
});
it('loginRedirect: o next leva caminho e query; o fragmento segue fragmento, fora da query', () => {
  const r = loginRedirect(new URL('http://h/sala/abc?x=1#senha=s3gredo'));
  expect(r).toBe('/login?next=%2Fsala%2Fabc%3Fx%3D1#senha=s3gredo');
  expect(r.split('#')[0]).not.toContain('s3gredo');
});
it('isBare: login, convite, redefinir e o /admin não têm a moldura do site', () => {
  for (const p of ['/login', '/login/senha', '/convite', '/redefinir', '/admin', '/admin/contas']) expect(isBare(p), p).toBe(true);
  for (const p of ['/', '/conta', '/convites', '/salas', '/administracao']) expect(isBare(p), p).toBe(false);
});
it('401 de rota que não é pública encerra a sessão na tela; 401 de rota pública não', async () => {
  // o teste de hoje, com authProfile no lugar de metrics para provar que o nome começar com "auth" não basta
});
```

`lib/admin/nav.test.ts`:

```ts
it('hasAdminArea: nenhuma permissão não tem área; server.read tem o painel; invites.manage tem Convites', () => {
  expect(hasAdminArea(account([]))).toBe(false);
  expect(hasAdminArea(account(['server.read']))).toBe(true);
  expect(hasAdminArea(account(['invites.manage']))).toBe(true);
  expect(hasAdminArea(null)).toBe(false);
});
```

`lib/api.test.ts` e `lib/editor/upload.test.ts`: nenhum pedido leva `x-actor` (`expect(new Headers(init.headers).get('x-actor')).toBeNull()`; o envio tus sem a chave `headers['x-actor']`). `lib/sync/room-sync.test.ts`: os `room:join` esperados perdem `nickname` (`{ roomId: 'r1' }`, `{ roomId: 'r1', password: '007' }`, `{ roomId: 'r1', ownerKey: 'k123' }`).

- [ ] **Step 3: Rode e veja falhar.** Run: `npx vitest run apps/api/test/auth.conta.test.ts apps/web/src/lib/auth/session.test.ts apps/web/src/lib/admin/nav.test.ts apps/web/src/lib/api.test.ts apps/web/src/lib/editor/upload.test.ts apps/web/src/lib/sync/room-sync.test.ts`. Expected (previsão, não medida): falham por rota inexistente, por nome que não existe (`homeFor`, `loginRedirect`, `isBare`, `hasAdminArea`), pelo `safeNext` de hoje (que devolve `/admin`) e pelo `x-actor` e `nickname` ainda enviados.

- [ ] **Step 4: Implemente a API da conta e o contrato**, com os nomes da seção **Interfaces**, e tire do shared os exports do apelido.

- [ ] **Step 5: Implemente a web.**
  - `+layout.svelte`: sem o pedido de apelido. Sem sessão (`$account === null`) fora de `isAuthPage` → `goto(loginRedirect(page.url), { replaceState: true })`; troca pendente → `/login/senha?next=…`. As páginas do site só se desenham com conta carregada e sem troca pendente (nenhum pedido sai antes, então nenhum 401 aparece na tela de quem chega sem sessão). `isBare` decide a moldura. Cabeçalho: avatar e `displayName` da conta, com o menu "Minha conta" (`/conta`) e "Sair"; "Administração" só com `hasAdminArea`. No `onMount`, remove a chave `friend-cine:nickname` do `localStorage` (em `try`).
  - `admin/+layout.svelte`: conta sem área (`!hasAdminArea`) → `goto('/', { replaceState: true })`.
  - `/login`: campo "E-mail ou usuário" (`autocomplete="username"`), lead "Entre para assistir com seus amigos.", sem o aviso de "só a administração"; abaixo do formulário, um `<details>` "Esqueci a senha" com "Peça a quem te convidou um link de redefinição de senha."; depois de entrar, `safeNext(next) ?? homeFor(conta)`, levando de volta o fragmento de `location.hash` quando o destino veio do `next`; troca pendente vai para `/login/senha` com o mesmo `next`. `/login/senha` usa `safeNext(next) ?? homeFor(conta)`.
  - `/convite` (moldura `AuthShell`): lê o token de `location.hash`, apaga o fragmento do endereço na hora (a forma do SvelteKit usada em `sala/[id]/+page.svelte`: `goto(location.pathname + location.search, { replace: true, shallow: true, state: page.state })`), chama `inviteCheck`. 404 → só o texto `INVITE_INVALID`. Válido: "E-mail" só leitura com o e-mail, "Senha" e "Repita a senha" (regras de `lib/auth/password-rules.ts`), senhas diferentes → "As senhas não são iguais." sem chamar a API; "Criar conta" → `authRegister` → `account.set` → `goto(homeFor(conta))`. Com sessão aberta: "Você está com a conta <rótulo> aberta neste aparelho." e o botão "Sair e continuar" (chama `logout` e mostra o formulário).
  - `/redefinir` (moldura `AuthShell`): mesmo jeito de ler e apagar o token; `resetCheck` → "Conta: <rótulo>"; duas senhas; "Salvar senha" → `authReset` → "Senha trocada. Entre com a senha nova." com o link "Entrar" (`/login`). 404 → só `RESET_INVALID`.
  - `/conta`: "Minha conta"; "Nome" editável (`authProfile`); "E-mail" só leitura, ou "Usuário" para conta sem e-mail; "Senha" com o link "Trocar senha" (`/login/senha?next=/conta`); "Aparelhos conectados" (`listMySessions`, navegador e data por `browserOf` e `dateTime` de `lib/admin/display.ts`, a atual marcada "Este aparelho", "Encerrar" nas outras por `endMySession`); "Sair".
  - `lib/api.ts`: sem o cabeçalho `x-actor`; `authFailure` só para rota fora de `PUBLIC_ROUTES`. `lib/editor/upload.ts`: sem `headers`. `room-sync.ts`: `room:join` sem `nickname`. `sala/[id]/+page.svelte`: sem a espera do apelido; `nickname: $account?.displayName ?? ''`. `WatchTogether.svelte`: `Sala de ${$account?.displayName}`.
  - `mocks/handlers.ts`: o `actor` do contexto passa a ser `mockAuth.me().account?.displayName ?? 'Anônimo'`; as 3 rotas novas com `notSimulated`.

- [ ] **Step 6: Rode e veja passar.** Run: o comando do Step 3, depois `npm run check`. Expected: saída 0.

- [ ] **Step 7: Confira as buscas** (rodadas no retrato):
  - `grep -rnwE "ACTOR_HEADER|encodeActor|decodeActor|ActorSchema|actorName|NicknameGate" apps/web/src apps/web/scripts apps/api/src apps/api/test packages/shared/src packages/shared/test --include=*.ts --include=*.svelte --include=*.py` → hoje 70 linhas; depois → nada.
  - `grep -rn "x-actor" apps/api/src apps/api/test apps/web/src apps/web/scripts packages/shared/src packages/shared/test docs/features --include=*.ts --include=*.svelte --include=*.py --include=*.md` → hoje 19 linhas; depois das Tasks 2 e 3 → nada.

- [ ] **Step 8: Documente** em `docs/features/web-telas.md`: as regras comuns dizem que sem sessão toda tela leva ao `/login` (o `next` e o fragmento), sem apelido; `/login` com e-mail ou usuário, "Esqueci a senha" e o destino por permissão; `/convite`, `/redefinir` e `/conta`; o cabeçalho com "Minha conta" e "Administração" só para quem tem área. As frases de "assistir sem conta" e do diálogo de apelido saem.

- [ ] **Step 9: Commit.**

```bash
git add -- apps/api/src/auth/me.ts apps/api/src/app.ts apps/api/test/auth.conta.test.ts packages/shared/src packages/shared/test apps/web/src docs/features/web-telas.md
git commit -m "feat(web): login por e-mail, registro, redefinição, página da conta e fim do apelido"
```

---

### Task 4: Admin com convites e link de redefinição

**Files:**
- Create: `apps/web/src/lib/admin/invites.ts`, `apps/web/src/lib/admin/invites.test.ts`, `apps/web/src/lib/admin/LinkModal.svelte`, `apps/web/src/lib/admin/InviteModal.svelte`, `apps/web/src/routes/admin/convites/+page.svelte`
- Modify: `apps/web/src/routes/admin/contas/+page.svelte` (rótulo, "Gerar link de redefinição"), `apps/web/src/lib/admin/AccountModal.svelte` (campo "E-mail" na edição; o usuário só leitura mostra o rótulo), `apps/web/src/lib/admin/PasswordModal.svelte` (rótulo), `apps/web/src/routes/admin/sessoes/+page.svelte` (rótulo)
- Modify: `docs/features/web-telas.md` (telas Convites e Contas do `/admin`)

**Interfaces:**
- Consumes (Task 1): `listInvites`, `createInvite`, `revokeInvite`, `renewInvite`, `createResetLink`, `updateAccount` com `email`, `listRoles` (pede `accounts.manage`), `InviteSchema`, `InviteState`, `accountLabel`, o item Convites do `ADMIN_NAV`. (Task 3): `hasAdminArea`, `can`.
- Produces (`lib/admin/invites.ts`): `inviteLink(origin: string, token: string): string` = `` `${origin}/convite#${token}` ``; `resetLink(origin: string, token: string): string` = `` `${origin}/redefinir#${token}` ``; `INVITE_STATE_LABEL: Record<InviteState, string>` = `{ pending: 'Pendente', used: 'Usado', expired: 'Vencido', revoked: 'Revogado' }`; `inviteActions(i: Invite): ('revoke' | 'renew')[]` (pendente: `['revoke', 'renew']`; vencido ou revogado: `['renew']`; usado: `[]`); `canChooseRole(a: SessionAccount | null | undefined): boolean` (= `accounts.manage`).

- [ ] **Step 1: Escreva os testes** em `apps/web/src/lib/admin/invites.test.ts`:

```ts
it('links: convite e redefinição com o token no fragmento', () => {
  expect(inviteLink('http://192.168.2.14:4000', 'abc')).toBe('http://192.168.2.14:4000/convite#abc');
  expect(resetLink('https://x.trycloudflare.com', 'abc')).toBe('https://x.trycloudflare.com/redefinir#abc');
});
it('ações por estado: pendente revoga e gera de novo; vencido e revogado só geram; usado nada', () => {
  expect(inviteActions(convite('pending'))).toEqual(['revoke', 'renew']);
  expect(inviteActions(convite('expired'))).toEqual(['renew']);
  expect(inviteActions(convite('revoked'))).toEqual(['renew']);
  expect(inviteActions(convite('used'))).toEqual([]);
});
it('rótulos dos estados e quem escolhe o cargo', () => {
  expect(INVITE_STATE_LABEL).toEqual({ pending: 'Pendente', used: 'Usado', expired: 'Vencido', revoked: 'Revogado' });
  expect(canChooseRole(conta(['invites.manage']))).toBe(false);
  expect(canChooseRole(conta(['invites.manage', 'accounts.manage']))).toBe(true);
});
```

E, no molde de `lib/torrent/TorrentCard.test.ts` (render no servidor), `LinkModal.test.ts`:

```ts
it('mostra o link num campo só leitura e o botão de copiar com o texto pedido', () => {
  const body = render(LinkModal, { props: { open: true, title: 'Convite criado', link: 'http://h/convite#abc', copyLabel: 'Copiar convite', onclose: vi.fn() } }).body;
  expect(body).toContain('value="http://h/convite#abc"');
  expect(body).toMatch(/<input[^>]*readonly/);
  expect(body).toContain('Copiar convite');
  expect(body).toContain('O link aparece só agora.');
});
```

(Acrescente `apps/web/src/lib/admin/LinkModal.test.ts` à lista **Files** ao criá-lo.)

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/web/src/lib/admin/invites.test.ts apps/web/src/lib/admin/LinkModal.test.ts`. Expected (previsão, não medida): falham por módulo inexistente.

- [ ] **Step 3: Implemente.**
  - `LinkModal.svelte` (molde `lib/sala/ShareDialog.svelte`, com o `<dialog>`, o foco de volta e `nav:close`): props `{ open, title, link, copyLabel, onclose }`; campo só leitura que se seleciona ao focar; botão `copyLabel` com `navigator.clipboard.writeText`; status "Link copiado" ou, na falha (o `http` da rede local não dá a área de transferência), "Não foi possível copiar. Selecione o link e copie à mão."; o texto "O link aparece só agora. Se perder, use \"Gerar de novo\"." (na redefinição: "…gere outro link.").
  - `InviteModal.svelte` (molde `AccountModal.svelte`): "E-mail" (validado por `EmailSchema`), "Cargo" só com `canChooseRole` (lista de `listRoles`, Usuário pré-escolhido); "Criar convite" → `createInvite`; 409 vira erro no campo do e-mail; ao criar, entrega o `token` para a página abrir o `LinkModal` com `inviteLink(location.origin, token)` e "Copiar convite".
  - `/admin/convites`: título "Convites", botão "Convidar"; tabela E-mail, Cargo, Convidado por, Validade (`dateTime`), Estado (`INVITE_STATE_LABEL`); por linha, os botões de `inviteActions` ("Revogar" com confirmação, "Gerar de novo" → `renewInvite` → `LinkModal`); estados vazio, carregando e erro como as outras telas do `/admin` (`createLoad`).
  - `/admin/contas`: tudo que mostrava `username` mostra `accountLabel`; "Gerar link de redefinição" ao lado de "Repor senha", fora da própria conta → `createResetLink` → `LinkModal` com `resetLink(location.origin, token)` e "Copiar link". `AccountModal` na edição ganha "E-mail" (manda `email` só se mudou). `PasswordModal` e `/admin/sessoes`: `accountLabel`.

- [ ] **Step 4: Rode e veja passar.** Run: o comando do Step 2, depois `npm run check`. Expected: saída 0.

- [ ] **Step 5: Documente** em `docs/features/web-telas.md` a tela Convites (colunas, ações por estado, o link que aparece uma vez, quem escolhe o cargo) e, em Contas, o e-mail na edição e "Gerar link de redefinição".

- [ ] **Step 6: Commit.**

```bash
git add -- apps/web/src/lib/admin apps/web/src/routes/admin docs/features/web-telas.md
git commit -m "feat(web): convites e link de redefinição no /admin"
```

---

### Task 5: Simulado, fumaça, documentação e roteiro de conferência

**Files:**
- Modify: `apps/web/src/mocks/auth.ts` (duas contas: a admin e a convidada sem permissão; tokens simulados), `apps/web/src/mocks/admin.ts` (convites, links de redefinição, e-mail das contas), `apps/web/src/mocks/handlers.ts` (implementação de verdade das 12 rotas novas; guarda pela `PUBLIC_ROUTES`; sai `notSimulated`), `apps/web/src/mocks/auth.test.ts`, `apps/web/src/mocks/admin.test.ts`
- Modify: `apps/web/scripts/fumaca.py`
- Modify: `docs/features/admin-e-login.md` (seção "Conferência depois de publicar"), `docs/features/web-telas.md` (roteiro do simulado: tokens e contas)

**Interfaces:**
- Consumes: todas as rotas novas (Tasks 1 e 3), `PUBLIC_ROUTES` (Task 2), `INVITE_INVALID`, `RESET_INVALID`, `accountLabel`; as telas `/convite`, `/redefinir`, `/conta`, `/admin/convites` (Tasks 3 e 4).
- Produces (simulado): token `convite-simulado` (válido, `convidado@exemplo.com`, cargo Usuário), `convite-usado` (dá `INVITE_INVALID`), `redefinir-simulado` (conta `bia`); entrar como convidado (pelo registro) dá conta sem permissão nenhuma; `?com-sessao` volta à admin, `?sem-sessao` ao visitante, como hoje. A guarda simulada: rota em `PUBLIC_ROUTES` passa; o resto pede sessão sem troca pendente (o simulado não confere permissão por rota, e o roteiro diz isso).

- [ ] **Step 1: Escreva os testes do simulado** em `mocks/auth.test.ts` (o "visitante: … sala continua aberta" muda) e `mocks/admin.test.ts`:

```ts
it('visitante: só as rotas públicas respondem; catálogo e salas dão 401', async () => {
  expect((await call('authMe')).json).toEqual({ account: null, mail: false });
  for (const n of ['listRooms', 'listTitles', 'metrics'] as const) expect((await call(n)).status, n).toBe(401);
});
it('convite simulado: conferir dá o e-mail; registrar entra como convidado, sem permissão; o usado dá a resposta de inválido', async () => {
  expect((await call('inviteCheck', { token: 'convite-simulado' })).json).toEqual({ email: 'convidado@exemplo.com' });
  const r = await call('authRegister', { token: 'convite-simulado', password: 'senha-boa-123' });
  expect(r.json?.account).toMatchObject({ email: 'convidado@exemplo.com', permissions: [] });
  expect(await call('inviteCheck', { token: 'convite-usado' })).toMatchObject({ status: 404, json: { error: { message: INVITE_INVALID } } });
});
it('redefinição simulada: conferir dá o rótulo; usar uma vez vale, a segunda dá RESET_INVALID', async () => { /* … */ });
it('convites no simulado: criar devolve o token uma vez; a lista não o traz; revogar e gerar de novo seguem as regras da API', async () => { /* … */ });
it('conta: trocar o nome, listar as próprias sessões e encerrar outra; a atual é 409', async () => { /* … */ });
```

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/web/src/mocks`. Expected (previsão, não medida): os novos falham com 501 `Ainda não simulado`; o do visitante falha porque catálogo e salas ainda respondem 200.

- [ ] **Step 3: Implemente o simulado** com as regras da API que as telas mostram (409 de e-mail com conta, revogar só o pendente, gerar de novo fora do usado, a própria sessão não se encerra por `endMySession`) e tire `notSimulated`.

- [ ] **Step 4: Rode e veja passar.** Run: `npx vitest run apps/web/src/mocks`, depois `npm run check`. Expected: saída 0. Busca: `grep -rn "notSimulated" apps/web/src` → nada (o nome nasce na Task 1).

- [ ] **Step 5: Atualize o roteiro de fumaça** (`apps/web/scripts/fumaca.py`; quem roda é o orquestrador). Sai o `add_init_script` do apelido. Passos novos, antes do catálogo:
  1. `BASE/salas?sem-sessao` → `wait_for_url("**/login?next=%2Fsalas")`; `passo("sem sessão vai ao login com o next")`.
  2. `BASE/convite#convite-simulado` → o campo "E-mail" mostra `convidado@exemplo.com`; o cabeçalho do site não aparece (`pg.locator("header").count() == 0`); preenche "Senha" e "Repita a senha" e clica "Criar conta" → `wait_for_url(BASE + "/")`; o link "Administração" não existe; `passo("convite: registro e Início para quem só tem conta")`.
  O fluxo de hoje segue com a conta convidada. No fim: `BASE/admin/convites?com-sessao` → "Convidar" → e-mail `amiga@exemplo.com` → "Criar convite" → o campo do link contém `/convite#` e há o botão "Copiar convite"; `passo("admin gera convite com o link para copiar")`. A docstring diz os passos novos.

- [ ] **Step 6: Documente.** `docs/features/admin-e-login.md` ganha "Conferência depois de publicar": o dono entra com a conta `admin` (pelo usuário), põe o próprio e-mail em `/admin/contas` se quiser, gera um convite, abre o link numa janela anônima, cria a conta, confere que ela vai ao Início sem "Administração", que sem sessão toda tela leva ao login e que o Chromecast ainda toca; se perder o acesso, `npm run admin:repor`. `docs/features/web-telas.md`, no roteiro do simulado: os três tokens e como voltar à admin (`?com-sessao`).

- [ ] **Step 7: Confira a busca do apelido guardado:** `grep -rn "friend-cine:nickname" apps/web/src apps/web/scripts` → hoje 5 linhas; depois → 1 (a remoção em `routes/+layout.svelte`).

- [ ] **Step 8: Commit.**

```bash
git add -- apps/web/src/mocks apps/web/scripts/fumaca.py docs/features/admin-e-login.md docs/features/web-telas.md
git commit -m "feat(web): simulado das contas por convite, fumaça e roteiro de conferência"
```

---

## Depois das tarefas (orquestrador)

- [ ] **MariaDB local:** sobe o MariaDB descartável (binário 12.2, `127.0.0.1:3307`, que não fica no ar) e roda `node scripts/test-mysql.mjs`. Expected: a suíte da API inteira passa no MariaDB, inclusive `db.migracao-0011.test.ts` (a conta admin preservada) e `db.clonar.test.ts`. Nunca o servidor da produção.
- [ ] **Fumaça:** sem outro `vite dev` do mesmo checkout rodando, `python apps/web/scripts/fumaca.py`. Expected: `FUMAÇA PASSOU`.
- [ ] **Revisão do ramo inteiro**, conferindo: nenhuma rota pública fora de `PUBLIC_ROUTES` e das três abertas do desenho; nenhum token em listagem, atividade ou log; o dono não fica trancado fora (`admin:repor` funciona, e a conta `admin` entra pelo usuário depois da `0011`); sem sessão, nenhuma tela do site dá erro, e toda leva ao login; o Chromecast continua tocando.
- [ ] **Publicação** é decisão do dono, depois de tudo acima: publicar, o dono entra, gera os convites e manda. A volta de uma `0011` aplicada não tem migração de descida: antes de publicar, a cópia do banco de produção (`db:copiar`/`db:ensaio`, como nas frentes anteriores) é o caminho de volta.
