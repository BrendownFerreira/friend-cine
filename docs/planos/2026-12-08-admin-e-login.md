# Plano: área administrativa (/admin) e base de autenticação (/login)

**Objetivo:** separar o uso (apelido) da administração (conta com sessão), com a API recusando quem não tem a permissão.

**Desenho:** [docs/design/2026-12-08-admin-e-login-design.md](../design/2026-12-08-admin-e-login-design.md) (aprovado pelo dono em 2026-12-08). O desenho manda; este plano diz como dividir.

**Conferido em:** cbcdb2d Merge: leva 3 da revisão

**Para quem executa:** as etapas vão na ordem abaixo; 2 e 3 podem andar juntas depois da 1, porque não dividem arquivos. Cada etapa tem dono de arquivo: o que estiver fora da lista se reporta, não se edita. Ninguém faz commit, troca de ramo, roda migração contra banco, sobe servidor ou lê `.env`.

## Regras de todas as etapas

- Ramo `dev/admin`. Produção só recebe quando as etapas 1 a 4 estiverem prontas.
- Senha, token de sessão e hash nunca aparecem em log, URL, resposta, atividade ou mensagem de erro.
- Sem dependência nova: hash com `scrypt` de `node:crypto`; cookie lido e gravado à mão.
- Textos e comentários em português; identificadores em inglês; fim de linha CRLF preservado.
- Teste primeiro: o teste falha, o código entra, o teste passa.
- Migração publicada não se edita. A do MySQL é escrita à mão no molde das anteriores (`apps/api/prisma/mysql/migrations/0009_torrent_identidade`), sem rodar `db:migracao`; quem orquestra confere contra um MariaDB local descartável.

## Contratos entre as etapas

Estes nomes são fixos: quem cria é a etapa 1, quem usa são as outras.

### `packages/shared`

- `PERMISSIONS`: tupla `as const` com, nesta ordem, `catalog.write`, `incoming.manage`, `torrent.manage`, `media.manage`, `queue.manage`, `collections.manage`, `classification.manage`, `activity.read`, `server.read`, `accounts.manage`, `settings.manage`. `PermissionSchema = z.enum(PERMISSIONS)`, `type Permission`.
- `SessionAccountSchema`: `{ id, username, displayName, role: { id, slug, name }, permissions: Permission[], mustChangePassword: boolean }`.
- Rotas em `routes`: `authLogin` (`POST /api/v1/auth/login`, corpo `{ username, password }`, resposta `{ account }`), `authLogout` (`POST /api/v1/auth/logout`, 204), `authMe` (`GET /api/v1/auth/me`, resposta `{ account: SessionAccount | null }`, sempre 200), `authPassword` (`POST /api/v1/auth/password`, corpo `{ current, next }`, resposta `{ account }`).
- `ErrorCode` ganha `UNAUTHORIZED` (401) e `TOO_MANY_REQUESTS` (429). `FORBIDDEN` (403) é sessão válida sem a permissão, ou com troca de senha pendente.
- `ActivityEntity` ganha `account`, `role`, `session`, `setting`; `ActivityAction` ganha `login`, `logout`.

### API (`apps/api/src/auth/`)

- `password.ts`: `hashPassword(plain): Promise<string>`, `verifyPassword(plain, stored): Promise<boolean>` (comparação em tempo constante).
- `sessions.ts`: `createSession(db, accountId, meta): Promise<{ token, expiresAt }>`, `readSession(db, token): Promise<SessionAccount & { sessionId } | null>` (nulo se vencida, encerrada ou conta desligada), `revokeSession`, `revokeAccountSessions(db, accountId, exceptSessionId?)`. O banco guarda só o SHA-256 do token.
- `guard.ts`: cada rota declara `config: { permission: Permission }` (ou `config: { open: true }` para as abertas que não são `GET`). Um `preHandler` global lê o cookie `fc_session`, põe `req.account` (ou nulo) e aplica: sem sessão → 401; `mustChangePassword` → 403, salvo em `authMe`, `authPassword`, `authLogout`; sem a permissão → 403; em método que não é `GET`, `Origin` presente e diferente do host → 403. Exporta `actorOf(req): { name: string; accountId: number | null }` (a conta se houver; senão o apelido do cabeçalho, como hoje) e `requirePermission(req, p)` para o que não é rota do Fastify (tus, socket).
- `seed.ts`: `ensureDefaults(db, config)` cria os cargos `admin` (todas as permissões) e `user` (nenhuma) e, se não há conta nenhuma, a conta `ADMIN_USERNAME`/`ADMIN_PASSWORD` (padrão `admin`/`admin`) com `mustChangePassword`. Chamada em `apps/api/src/index.ts`, depois da cópia de partida.
- `apps/api/test/auth.helpers.ts`: `adminSession(app, db): Promise<{ cookie: string; headers: Record<string, string> }>` cria conta admin sem troca pendente e devolve o cabeçalho pronto. É o que os testes existentes passam a mandar no lugar do apelido.

### Web (`apps/web/src/lib/auth/`)

- `session.ts`: store `account` (`SessionAccount | null | undefined`; `undefined` enquanto carrega), `loadSession()`, `login(username, password)`, `logout()`, `changePassword(current, next)`, e `can(permission)` (store derivado de booleano).
- `Can.svelte`: mostra o conteúdo só com a permissão.
- O simulado (`apps/web/src/mocks`) responde as rotas de `auth`; por padrão já há sessão de admin, e `?sem-sessao` na URL simula visitante.

## Etapa 1: banco, sessão e login (API e contratos)

**Arquivos:** `apps/api/prisma/schema.prisma`, o schema derivado e as migrações `0010_contas` dos dois bancos, `apps/api/src/auth/**`, `apps/api/src/config.ts`, `apps/api/src/index.ts`, `apps/api/src/app.ts` (só registrar o módulo), `apps/api/src/db/**` (listas de tabelas de copiar e clonar), `apps/api/scripts/admin-repor.ts` e o script `admin:repor` no `package.json`, `packages/shared/src/**`, `apps/api/test/auth*.test.ts`, `apps/api/test/auth.helpers.ts`, `apps/api/test/db.*.test.ts`.

- Tabelas `accounts`, `roles`, `role_permissions`, `sessions`, `settings` e `activity.account_id`, como no desenho (tipos e cascatas lá). `CHECK` de `activity` reescrito para as entidades e ações novas.
- Rotas de `auth` com limite de tentativas por endereço e por usuário (espera crescente, sem trava fixa), usando o endereço de `rooms/address.ts`.
- `Secure` no cookie pelo `X-Forwarded-Proto`, com a regra de confiança de `TRUST_CF_CONNECTING_IP`.
- Login e logout registram atividade (`entity: 'session'`).
- `npm run admin:repor`: repõe a senha do admin, encerra as sessões dele e liga a troca obrigatória.
- Nesta etapa o `preHandler` já existe, mas nenhuma rota antiga declara permissão: nada muda para quem usa.

**Testes:** hash e verificação; login certo, errado (mensagem única) e limitado; `me` sem sessão é 200 com conta nula; troca de senha encerra as outras sessões e recusa `admin` e menos de 8 caracteres; sessão vencida, encerrada e de conta desligada não vale; troca pendente só deixa `me`, `password`, `logout`; `ensureDefaults` é idempotente; migração 0010 nos dois bancos (molde `db.migracao-0006.test.ts`); nenhum segredo nas respostas nem na atividade.

## Etapa 2: proteção da API

**Arquivos:** `apps/api/src/catalog/**`, `media/**`, `torrent/**`, `jobs/**`, `uploads/**`, `routes/**`, `tmdb/**`, `rooms/**` (só marcar as abertas), `socket.ts`, `activity.ts`, `actor.ts`, e os testes dessas áreas.

- Cada rota recebe `config.permission` pela tabela do desenho; salas (`POST`/`DELETE`) recebem `config.open`.
- `requireActor` dá lugar a `actorOf` nas rotas guardadas; `recordActivity` grava `accountId`.
- tus guardado antes do `hijack`; socket `/jobs` só com sessão e `queue.manage`; `/api/docs` com `server.read`.
- **Teste de mundo fechado** (`apps/api/test/auth.rotas.test.ts`): coleta as rotas pelo `onRoute` e falha se alguma que não é `GET` não tiver `permission` nem `open`, e se alguma leitura de gestão (lista fechada no teste: activity, jobs, metrics, disk, incoming, torrents, loose-subtitles, tmdb) estiver sem `permission`.
- Os testes existentes trocam o cabeçalho de apelido por `adminSession`; cada grupo ganha um caso "sem sessão → 401" e um "sem a permissão → 403".

## Etapa 3: /login, moldura do /admin e painel (web)

**Arquivos:** `apps/web/src/lib/auth/**`, `apps/web/src/lib/admin/**` (moldura, navegação, painel), `apps/web/src/routes/login/**`, `apps/web/src/routes/admin/+layout.svelte` e `+page.svelte`, `apps/web/src/routes/+layout.svelte`, `apps/web/src/lib/api.ts`, `apps/web/src/mocks/**` (rotas de `auth`), `apps/web/src/lib/fila/ServerMetrics.svelte` (muda de dono: passa a ser do painel).

- `/login`: usuário e senha, erro único, aviso de que só a administração entra por aqui; troca de senha obrigatória antes do `/admin`.
- `/admin` sem sessão vai para `/login`; `/login` e `/admin` não abrem o pedido de apelido nem mostram o cabeçalho do site.
- Moldura do `/admin`: lateral no desktop, gaveta no celular, com os itens do desenho (os que ainda não existem ficam para as etapas 4 e 5), a conta e "Sair".
- Painel: saúde do servidor (o painel e as métricas que estavam na Fila), resumo da fila, o que espera na Entrada, falhas e atividade recentes, cada bloco só com a permissão dele.
- No site: o cabeçalho mostra a conta no lugar do apelido quando há sessão; o menu "Gerenciar" vira o link "Administração" para quem tem sessão e some para os outros.
- Visual: os tokens e componentes do site (`lib/ui`), densidade maior. Conferir em 1280 e 390 px, com teclado e leitor de tela.

## Etapa 4: migração das telas de gestão (web)

**Arquivos:** `apps/web/src/routes/admin/**` (menos o que a etapa 3 criou), as rotas antigas `entrada`, `fila`, `atividade`, `classificacao`, `titulo/[id]/editar` (viram redirecionamento), `colecoes`, `colecao/[id]`, `titulo/[id]`, `catalogo`, a página inicial, e os componentes de `lib/entrada`, `lib/fila`, `lib/editor`, `lib/colecoes` no que for preciso para mudar de endereço.

- As telas mudam de endereço e de moldura, não de comportamento. `/admin/titulos` é a lista de gestão nova (busca, formato, qualidade, estado) que leva ao editor.
- `/colecoes` e `/colecao/<id>` ficam de leitura; criar, editar, ordenar e apagar vão para `/admin/colecoes`.
- Todo controle de gestão em tela de uso fica atrás da permissão: "Editar" do título, "Ir para Entrada" do início, do catálogo e do editor.
- Links internos, `docs/features/*.md`, o roteiro de fumaça e os testes seguem os endereços novos.

## Etapa 5: contas, cargos, sessões e configuração

**Arquivos:** rotas e contratos de `accounts`, `roles`, `sessions`, `settings` (API e `packages/shared`), `apps/web/src/routes/admin/contas`, `cargos`, `sessoes`, `configuracao`, e o simulado.

- Regras do desenho: não desligar nem rebaixar a última conta com `accounts.manage`; cargo de sistema não se apaga nem se renomeia; cargo em uso não se apaga; chave de configuração fora da lista é recusada.
- `/admin/configuracao` recebe a ação "Atualizar dados do TMDB de todos", que sai da Classificação.
- Pode ir numa segunda publicação.

## O que a revisão final confere

- Rota de escrita sem guarda (o teste de mundo fechado passa, e a lista de abertas é só a do desenho).
- Segredo em resposta, log ou atividade.
- O dono trancado fora: `admin:repor` funciona com o serviço parado e com ele no ar.
- Visitante sem sessão: assistir, sala, chat e Chromecast funcionam; nenhum botão de gestão aparece; nenhuma tela dá erro.
- O cookie atrás do túnel: `Secure` ligado em HTTPS e desligado no acesso pela rede local.
