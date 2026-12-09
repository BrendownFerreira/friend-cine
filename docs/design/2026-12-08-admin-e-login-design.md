# Área administrativa (/admin) e base de autenticação (/login)

Data: 2026-12-08. Situação: conferido contra o código por um segundo leitor; aguardando a aprovação do dono.

## Intenção

Hoje tudo é aberto: qualquer pessoa com um apelido edita, apaga, envia e mexe na fila. Este trabalho separa o site em duas
partes, antes da autenticação de usuário de verdade:

- **Uso** (como hoje, com apelido): ver o catálogo, assistir, criar e entrar em salas, conversar.
- **Administração** (`/admin`, atrás de `/login`): todos os cadastros, ações, configuração e manutenção.

Para o usuário comum nada muda, a não ser deixar de ver o que era de gestão. É a base da autenticação: contas, cargos,
permissões e sessões já nascem no banco, mas só a conta de administrador entra. Cadastro e login de usuário comum ficam
para depois.

## Decisões do dono (2026-12-08, ao pé da letra)

1. Proteção: "Bloquear na API". As rotas de escrita passam a exigir sessão de admin; só esconder a tela não basta.
2. Senha padrão: "admin/admin, troca obrigatória". Nasce `admin`/`admin` em todo lugar e o primeiro login obriga a criar
   uma senha nova antes de abrir o `/admin`.
3. Usuário comum: "Assistir, salas e chat". Enviar arquivo, torrent, editar título, coleções, fila e atividade ficam só
   no `/admin`.
4. Banco: "Sim, tabelas de conta sessão, perms, roles/cargos, visão do servidor, auditoria, e todos os cruas, até padrão
   da dashvoard com as skills que falei para o design e telas, completando com boas práticas e bom design e arquitetura
   até no banco".
5. Do pedido: as métricas e o estado do servidor saem da Fila e vão para o painel do `/admin`; na interface, quem está
   logado aparece com a conta de admin no lugar do apelido; o `/login` do usuário comum existe só como tela, sem
   registrar nem fazer nada.

6. Janela do primeiro login (2026-12-08): "Aceito a janela". `admin`/`admin` vale de qualquer lugar até o primeiro login;
   o dono entra logo depois do deploy e troca a senha.
7. Configuração (2026-12-08): "Tabela de configurações". Uma tabela de configurações com tela em `/admin/configuracao`;
   as métricas do servidor continuam só ao vivo, sem histórico no banco.
8. Publicação (2026-12-08): "Tudo de uma vez". A produção só recebe quando a migração das telas também estiver pronta; os
   cadastros de contas, cargos e sessões podem vir numa segunda publicação.

## Objetivos

- Toda escrita de catálogo, Entrada, torrent, mídia, fila, coleções e classificação exige sessão com a permissão certa.
- Um `/admin` com painel, navegação própria e todas as telas de gestão que hoje estão no menu "Gerenciar".
- Contas, cargos, permissões e sessões no banco, com telas de cadastro no `/admin`.
- Auditoria: toda ação administrativa registra a conta que a fez.
- Endereços antigos (`/entrada`, `/fila`, `/atividade`, `/classificacao`, `/titulo/<id>/editar`) redirecionam para os
  novos. `/colecoes` e `/colecao/<id>` continuam no site, só de leitura.

## Fora do escopo

- Cadastro, login e perfil de usuário comum; recuperação de senha por e-mail; login por terceiros; dois fatores.
- Permissão por título ou por coleção (a permissão é por área).
- Mudar o que o usuário comum vê ou faz além de esconder a gestão.

## O que não pode acontecer

- O dono ficar trancado fora: sempre existe um caminho pelo servidor para repor a senha do admin.
- Senha, token de sessão ou hash em log, URL, resposta de API ou atividade.
- Uma rota de escrita esquecida sem guarda. A lista de rotas é fechada e conferida por teste.
- Sala, chat e assistir quebrarem para quem só tem apelido.

## Caminhos considerados

1. **Sessão no banco com cookie (escolhido).** Token aleatório no cookie `HttpOnly`, guardado no banco só como hash. Dá
   para listar e encerrar sessões, trocar a senha derruba as outras, e a conta de usuário comum cabe depois sem refazer.
   Custa uma migração e uma leitura de sessão por pedido autenticado.
2. **Token assinado sem banco (JWT).** Não precisa de tabela de sessão, mas não dá para encerrar uma sessão antes de
   vencer, e cargos e permissões teriam de ir dentro do token. Descartado: o dono pediu sessões e auditoria.
3. **Só esconder as telas.** Descartado pelo dono: o site está na internet.

## Banco

Tabelas novas (plural em snake_case, como o resto do schema; migração `0010_contas` nos dois bancos, a do SQLite escrita à mão):

| Tabela | Campos | Notas |
|---|---|---|
| `accounts` | `id`, `username` (único, minúsculo), `display_name` (até 32, porque vira o apelido nas salas), `password_hash`, `role_id` (não apaga cargo em uso), `must_change_password`, `disabled_at`, `last_login_at`, `created_at`, `updated_at` | `password_hash` em scrypt (`node:crypto`), com sal e parâmetros no próprio texto |
| `roles` | `id`, `slug` (único), `name`, `system`, `created_at`, `updated_at` | cargos de sistema (`admin`, `user`) não se apagam nem se renomeiam |
| `role_permissions` | `role_id`, `permission` | par único; `permission` é uma chave da lista do código |
| `sessions` | `id`, `account_id` (cascata), `token_hash` (único, SHA-256, 64 caracteres), `created_at`, `last_seen_at`, `expires_at`, `revoked_at`, `ip`, `user_agent` | índice por `account_id` e por `expires_at` |
| `settings` | `key` (único), `value` (JSON), `updated_by` (conta, nulo se a conta for apagada), `updated_at` | as chaves e os valores válidos são uma lista do código compartilhado; chave desconhecida é recusada. Nasce vazia: é onde entra depois a regra das versões automáticas, desligada por padrão |
| `activity` (existente) | ganha `account_id` (nulo para o histórico antigo; `SET NULL` se a conta for apagada) | `actor` continua com o nome mostrado. Os `CHECK` de `entity` e `action` são reescritos para aceitar `account`, `role`, `session` e as ações `login`, `logout` (no SQLite, a tabela é recriada) |

As permissões são uma lista fixa no código compartilhado (não é tabela: quem cria permissão é o código, não o admin):
`catalog.write`, `incoming.manage`, `torrent.manage`, `media.manage`, `queue.manage`, `collections.manage`,
`classification.manage`, `activity.read`, `server.read`, `accounts.manage`, `settings.manage` (ler e gravar as configurações e as ações de manutenção, como atualizar os dados do TMDB de todos).

Na primeira subida (e sempre que não houver nenhuma conta), o servidor cria os cargos `admin` (todas as permissões) e
`user` (nenhuma) e a conta `admin` com senha `admin` e `must_change_password` ligado. `ADMIN_USERNAME` e
`ADMIN_PASSWORD` no `.env` trocam esse padrão. O caminho de quem ficou trancado fora é um comando no servidor (`npm run admin:repor`), que repõe a senha da conta de admin,
encerra as sessões dela e pede a troca de novo. O admin padrão nasce na subida do servidor, depois da cópia de partida do
banco, e não nos testes. Conta desligada tem as sessões encerradas, e a leitura da sessão confere isso a cada pedido.

## API

- `POST /api/v1/auth/login` (`username`, `password`): cria a sessão e grava o cookie. Erro sempre igual ("Usuário ou
  senha incorretos"). Limite de tentativas por endereço e por usuário, no mesmo molde do bloqueio de senha das salas.
- `POST /api/v1/auth/logout`, `GET /api/v1/auth/me` (conta, cargo, permissões, `mustChangePassword`),
  `POST /api/v1/auth/password` (senha atual e nova; mínimo de 8 caracteres, diferente de `admin`; encerra as outras
  sessões).
- Cadastros: `accounts` (listar, criar, editar, desligar, repor senha), `roles` (listar, criar, editar permissões,
  apagar se não for de sistema e não tiver conta), `settings` (listar e gravar), `sessions` (listar as ativas, encerrar uma, encerrar todas de uma
  conta). Não dá para desligar ou rebaixar a última conta com `accounts.manage`.
- Cookie `fc_session`: `HttpOnly`, `SameSite=Lax`, `Path=/`; 30 dias, renovado pelo uso (no máximo a cada 5 minutos).
  `Secure` quando o pedido chegou por HTTPS: atrás do túnel o servidor só vê HTTP, então isso sai do `X-Forwarded-Proto`,
  com a mesma regra de confiança que as salas já usam para o endereço do visitante (`TRUST_CF_CONNECTING_IP`). O limite de
  tentativas por endereço usa esse mesmo endereço. Lido e gravado sem dependência nova.
- Erros novos no contrato: `UNAUTHORIZED` (401) e `TOO_MANY_REQUESTS` (429). `GET /auth/me` sem sessão responde 200 com
  conta nula.
- **Guarda**: cada rota declara a permissão que exige, e um passo único antes do tratamento confere a sessão. Vale para as
  escritas e para as leituras de gestão (atividade, fila, métricas, disco, Entrada, torrents, buscas no TMDB). O envio de
  arquivos (tus) é guardado antes de o pedido ser entregue à biblioteca: `incoming.manage` para arquivo novo, `media.manage`
  para arquivo próprio ou troca da original. O socket da fila (`/jobs`) só aceita conexão com sessão e `queue.manage`. A
  documentação da API (`/api/docs`) fica atrás de `server.read`. Apagar vídeo ou fonte é `catalog.write`. Classificar na
  Entrada cria título com `incoming.manage`. Com `mustChangePassword` ligado, só `me`, `password` e `logout`
  respondem. Como o cookie é `SameSite=Lax` e as escritas não são `GET`, a guarda também confere o cabeçalho `Origin`
  contra o host do pedido.
- **Quem fez**: nas rotas com guarda, o autor da atividade é a conta (`account_id` e o nome mostrado). O cabeçalho de
  apelido continua valendo só onde o usuário comum age (salas).
- Continuam abertos, com apelido: leituras do catálogo e de título, imagens, mídia (`/media` e manifestos, que o Chromecast
  busca sem cookie), salas (criar, apagar a própria, socket).
- Teste de mundo fechado: percorre todas as rotas registradas e falha se uma rota que não é `GET` estiver fora da lista
  de abertas e sem guarda.

## Telas

- `/login`: usuário e senha. Um aviso curto de que por enquanto só a administração entra por aqui. Depois de entrar,
  vai para `/admin` (ou para a troca de senha obrigatória).
- `/admin`: painel com a saúde do servidor (o painel "Saúde do servidor" e as métricas saem da Fila e vêm para cá), a
  fila em resumo, o que espera na Entrada, as falhas recentes e a atividade recente.
- Navegação própria do `/admin` (lateral no desktop, gaveta no celular), separada do cabeçalho do site:

| Endereço | Conteúdo | Vem de |
|---|---|---|
| `/admin` | painel | métricas da Fila |
| `/admin/entrada` | Entrada | `/entrada` |
| `/admin/fila` | Fila (sem as métricas) | `/fila` |
| `/admin/titulos`, `/admin/titulos/<id>` | lista de títulos para gestão e o editor | `/titulo/<id>/editar` |
| `/admin/colecoes`, `/admin/colecoes/<id>` | criar, editar, ordenar e apagar coleções | os controles de gestão de `/colecoes` e `/colecao/<id>`, que continuam como telas de uso, só de leitura |
| `/admin/classificacao` | categorias, gêneros, tags | `/classificacao` |
| `/admin/atividade` | auditoria, com filtro por conta | `/atividade` |
| `/admin/contas`, `/admin/cargos`, `/admin/sessoes` | cadastros novos | novo |
| `/admin/configuracao` | TMDB (atualizar todos), manutenção | botão hoje acima das abas da Classificação |

- `/login` e `/admin` não pedem apelido (o pedido de apelido do site não abre neles) e não mostram o cabeçalho do site.
- No site: o menu "Gerenciar" some para quem não é admin; para o admin vira um link "Administração". Os botões de
  editar, apagar, enviar e classificar, e os atalhos "Ir para Entrada" do início, do catálogo e do editor, só aparecem com
  a permissão. Logado, o cabeçalho mostra a conta no lugar do
  apelido, e as salas usam o nome mostrado da conta como apelido.
- O visual do `/admin` segue o sistema de design do site (mesmos tokens e componentes), com densidade maior e
  navegação de painel. As telas migradas mudam de endereço e de moldura, não de comportamento.

## Entrega em etapas

1. **Banco e sessão**: migração, contas, cargos, sessões, rotas de `auth`, criação do admin padrão, troca obrigatória.
2. **Guarda na API**: `requirePermission` em todas as rotas de escrita e de gestão, autor da atividade pela conta, teste
   de mundo fechado.
3. **`/login` e moldura do `/admin`**: tela de login, troca de senha, navegação, painel com as métricas.
4. **Migração das telas**: Entrada, Fila, títulos e editor, coleções, classificação, atividade, com redirecionamento
   dos endereços antigos e o site sem os controles de gestão.
5. **Cadastros novos**: contas, cargos, sessões, configuração.

As etapas 1 a 4 são construídas e testadas num ramo e vão juntas para produção; a 5 pode ir numa segunda publicação. A
migração do MariaDB roda sozinha na subida do serviço, então o ok do dono para o deploy é também o ok da migração. Logo
depois do deploy o dono entra com `admin`/`admin` e troca a senha.

## Deixado para quem constrói

- Parâmetros do scrypt e formato do texto do hash.
- Forma exata do limite de tentativas de login.
- Organização dos componentes da moldura do `/admin`.
- O simulado da web ganha a conta `admin` já logada por padrão e um jeito de simular "sem sessão".
