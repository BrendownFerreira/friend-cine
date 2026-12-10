# Área administrativa e login

O Friend Cine fica atrás do login: o **uso** (catálogo, assistir, salas e chat) pede uma conta com sessão, e a **administração** (tudo
o que muda o acervo ou o servidor) pede, além dela, a permissão. Este arquivo descreve a parte da API; as telas estão em
[telas](web-telas.md).

## O que o dono decidiu

- **Só entra quem foi convidado.** Não há cadastro aberto: a conta nasce de um convite (um link de uso único, preso a um e-mail) ou da
  conta `admin` da primeira subida.
- **Conta obrigatória.** Catálogo, salas e os dois sockets pedem sessão; sem ela, toda tela do site leva ao login.
- **Vídeo por link assinado.** O vídeo deixou de ser aberto: quem tem sessão recebe da API um link assinado por pessoa e por vídeo, e o
  servidor de mídia só entrega com ele. Sem cookie, para a TV continuar tocando: o Chromecast leva o token no endereço. Ver
  [mídia](../midia.md#a-mídia-sai-pelo-servidor-em-go). `/images/*` pede sessão.
- **Sem e-mail.** A porta de envio existe e está desligada. O dono copia o link do convite (ou da redefinição) na tela de
  administração e o manda à pessoa por onde quiser.
- **Recarregar `/convite` perde o token** (a tela apaga o fragmento do endereço): a pessoa abre o link de novo.

## Contas, cargos e permissões

- Uma **conta** tem usuário e e-mail (os dois minúsculos e únicos, cada um opcional, mas ao menos um deles), nome mostrado, senha
  (`scrypt`, nunca devolvida) e um **cargo**. A conta criada pelo convite tem só o e-mail; listas e resumos da atividade mostram o
  usuário, senão o e-mail.
- Um **cargo** é um conjunto de permissões. Dois nascem com o sistema e não se apagam nem se renomeiam: `admin` (todas as permissões,
  sempre) e `user` (nenhuma).
- As permissões são fixas no código (`PERMISSIONS` em `packages/shared`):

| Permissão | O que libera |
|---|---|
| `catalog.write` | criar, editar e apagar títulos, episódios, vídeos e fontes; buscar e atualizar pelo TMDB |
| `incoming.manage` | a Entrada: listar, identificar, classificar, descartar, legendas soltas, enviar arquivo novo |
| `torrent.manage` | torrents: listar, adicionar, baixar, pausar, cancelar |
| `media.manage` | versões, faixas de áudio e legenda, miniaturas, arquivo próprio e troca da original |
| `queue.manage` | a Fila: listar, cancelar e repetir tarefas, e a fila ao vivo |
| `collections.manage` | criar, editar e apagar coleções |
| `classification.manage` | categorias, gêneros e tags |
| `activity.read` | o histórico de atividade |
| `server.read` | métricas, disco e a documentação das rotas (`/api/docs`) |
| `accounts.manage` | contas, cargos e sessões |
| `settings.manage` | configurações |
| `invites.manage` | convites: listar, convidar para o cargo `user` (outro cargo pede também `accounts.manage`), revogar e gerar de novo |

Ninguém concede nem mexe em permissão que a própria conta não tem: para atribuir um cargo, editar um cargo ou mexer numa conta, quem pede
precisa ter todas as permissões envolvidas.

## A primeira conta

Na primeira subida, se não existe conta nenhuma, a API cria a conta `ADMIN_USERNAME` com a senha `ADMIN_PASSWORD` (padrão `admin` e
`admin`), no cargo `admin`, com **troca de senha obrigatória**: até trocar, a sessão só consegue ler a própria conta, trocar a senha e
sair. A senha nova tem no mínimo 8 caracteres e não pode ser `admin` nem a atual.

Quem ficou trancado fora roda, no servidor, `npm run admin:repor`: repõe a senha do administrador para a do `.env`, religa a conta,
devolve o cargo `admin`, encerra as sessões dela e liga a troca obrigatória.

## Sessão

- `POST /api/v1/auth/login` (`{ username, password }`, em que `username` é "e-mail ou usuário": com `@`, procura pelo e-mail, com
  maiúsculas e espaços valendo como o minúsculo) abre a sessão e grava o cookie `fc_session`: `HttpOnly`, `SameSite=Lax`,
  `Path=/`, 30 dias, renovado pelo uso. `Secure` entra quando o pedido chegou por HTTPS (atrás do túnel vale o `X-Forwarded-Proto`,
  com a mesma regra de confiança de `TRUST_CF_CONNECTING_IP`).
- O banco guarda só o SHA-256 do token.
- `GET /api/v1/auth/me` devolve `{ account, mail }`, com conta nula quando não há sessão (sempre 200); `mail` diz se o servidor envia
  e-mail.
- `POST /api/v1/auth/password` (`{ current, next }`) troca a senha e encerra as outras sessões da conta.
- `POST /api/v1/auth/logout` encerra a sessão.
- Senha errada, usuário que não existe e conta desligada respondem a mesma mensagem (401).
- Tentativas erradas são contadas por endereço (espera que dobra até 60 s) e por usuário ou e-mail (até 5 s; cada e-mail válido tem a
  sua conta, e todo texto fora do formato divide uma só); passou do limite, 429 com `Retry-After`. A contagem fica só na memória do
  processo. As quatro rotas de token (convite e redefinição) contam os erros na mesma chave do endereço.

## A guarda

A guarda é fechada por padrão: **toda rota pede sessão**, a não ser que declare `config.public`; com `config.permission`, pede também a
permissão. A conferência é feita em cada pedido (a documentação da API muda a configuração das rotas dela depois de registradas) e roda
antes de ler o corpo:

- sem sessão: 401 `UNAUTHORIZED` `Entre com a sua conta`;
- com troca de senha pendente: 403 `FORBIDDEN` `Troque a senha antes de continuar`, em toda rota que não é pública;
- sem a permissão: 403 `FORBIDDEN`;
- escrita vinda de outra origem (`Origin` diferente do host): 403, pública ou não.

As públicas são uma lista fechada, conferida por teste contra a tabela inteira de rotas:

- as de `PUBLIC_ROUTES` (`packages/shared`): `GET /api/v1/health`, `GET /api/v1/auth/me`, o login, a saída, a troca de senha (as duas
  conferem a sessão por dentro e valem com a troca pendente) e as quatro rotas de token (conferir e usar o convite, conferir e usar a
  redefinição);
- `GET /s/*` e os dois `master.m3u8` dos playables, **públicos com token**: a guarda os deixa passar sem cookie, e quem confere é a API e o servidor
  de mídia (`/s/*`) ou a própria rota (o master, com `?t=`), porque o Chromecast não manda o cookie. `/media/*` não existe mais.

Os arquivos do site (a SPA, e a resposta dela para caminho desconhecido) abrem sem sessão: sem eles não há tela de login. Um caminho do
backend que não existe responde 401 sem sessão e 404 com ela. A guarda exige sessão quando o endereço **ou** a rota que casou é do
backend: o roteador decodifica `/%61pi/...` para `/api/...` antes de casar, e olhar só o endereço deixaria o caminho codificado furar. As imagens (`/images`) pedem sessão e saem com
`Cache-Control: private`.

O envio de arquivos (`/uploads`) pede sessão em todos os métodos (a guarda global) e, por dentro, `incoming.manage` para arquivo novo ou
`media.manage` para arquivo próprio ou troca da original. Os dois sockets conferem a origem e a sessão no aperto de mão e a reconferem a
cada minuto, derrubando a conexão que não vale mais: o das salas (`/rooms`) pede só a sessão, e o nome do membro vem da conta; o da fila
ao vivo (`/jobs`), também `queue.manage`.

Quem fez é sempre a conta da sessão (a Atividade guarda a conta). O cabeçalho `x-actor` não é mais lido.

## Cadastros

Todos pedem `accounts.manage`, menos as configurações (`settings.manage`).

| Rota | Função |
|---|---|
| `GET /api/v1/accounts` | lista as contas |
| `POST /api/v1/accounts` | cria (`username`, `displayName?`, `password`, `roleId`); nasce com troca de senha obrigatória |
| `PATCH /api/v1/accounts/:id` | nome mostrado, cargo, e-mail (põe ou troca), ligar ou desligar (`disabled`) |
| `POST /api/v1/accounts/:id/password` | repõe a senha de outra conta, com troca obrigatória |
| `POST /api/v1/accounts/:id/reset-link` | gera o link de redefinição de senha de outra conta (ver "Redefinição de senha") |
| `DELETE /api/v1/accounts/:id/sessions` | encerra as sessões da conta |
| `GET /api/v1/roles` | lista os cargos, com as permissões e quantas contas usam |
| `POST /api/v1/roles`, `PATCH /api/v1/roles/:id`, `DELETE /api/v1/roles/:id` | cria, edita e apaga cargo |
| `GET /api/v1/sessions` | sessões abertas de todas as contas (a de quem pede vem marcada) |
| `DELETE /api/v1/sessions/:id` | encerra uma sessão |
| `GET /api/v1/settings`, `PATCH /api/v1/settings/:key` | lista e altera configurações |

Recusas com 409: tirar a última conta ligada com `accounts.manage` (desligando, trocando o cargo ou tirando a permissão do cargo),
desligar a própria conta, repor a própria senha por aqui, renomear ou apagar cargo de sistema, tirar permissão do `admin`, apagar cargo
em uso, usuário ou e-mail repetido. Desligar uma conta ou repor a senha encerra as sessões dela. Não há rota de apagar conta.

As configurações válidas ficam num registro no código (chave, formato do valor, padrão e descrição); chave fora dele é 404. Hoje o
registro está vazio: a tabela e as rotas existem para as regras que vierem.

## Convites

Pedem `invites.manage`. Quem só tem essa permissão convida para o cargo `user`; outro cargo pede também `accounts.manage` (403 sem ela),
e ninguém convida para um cargo com permissão que não tem.

| Rota | Função |
|---|---|
| `GET /api/v1/invites` | todos os convites (pendente, usado, vencido, revogado), do mais novo para o mais velho, com e-mail, cargo e quem convidou |
| `POST /api/v1/invites` | convida (`email`, `roleId?`; sem cargo, o `user`); devolve `{ invite, token }` |
| `DELETE /api/v1/invites/:id` | revoga o pendente (o que não está pendente: 409) |
| `POST /api/v1/invites/:id/renew` | revoga o anterior, se pendente, e cria outro com o mesmo e-mail e cargo; devolve `{ invite, token }` (usado: 409) |

- O token sai **uma vez só**, na resposta de quem cria ou gera de novo. A tela monta o link `<endereço público>/convite#<token>`: o token
  vai no fragmento, que o navegador não manda ao servidor. O banco guarda só o SHA-256 dele, e nem a lista nem a atividade o trazem.
- Vale por 7 dias, uma vez só, preso ao e-mail. O e-mail aceita só ASCII e vale como o minúsculo.
- E-mail que já tem conta: 409. Convite novo para um e-mail com convite pendente revoga o anterior (o link antigo deixa de valer).
- A atividade registra criar e gerar de novo (`invite`, `create`) e revogar (`invite`, `cancel`), com o e-mail.

## Registro

Rotas públicas, com o token no corpo (nunca na URL):

- `POST /api/v1/auth/invite/check` (`{ token }`) devolve `{ email }`.
- `POST /api/v1/auth/register` (`{ token, password }`) cria a conta e já abre a sessão (cookie `fc_session`, a da conta nova mesmo que o
  pedido traga o cookie de outra). A conta nasce com o e-mail do convite, sem usuário, com o nome mostrado tirado da parte antes do `@`
  (cortada em 32), no cargo do convite e sem troca de senha pendente. A senha segue a regra de sempre (400 `VALIDATION` fora dela).
- O convite é consumido por uma atualização condicional na mesma transação que cria a conta: de dois registros simultâneos, só um passa.
- Na hora de registrar a API reconfere: quem convidou existe, está ligado e tem todas as permissões do cargo do convite.
- Todo convite que não vale (desconhecido, malformado, vencido, usado, revogado, e-mail que virou conta, cargo que não passa na
  reconferência, quem convidou desligado) dá a mesma resposta: 404 `NOT_FOUND` com "Este convite não vale mais. Peça outro a quem te
  convidou."
- A atividade registra `account`, `create`, com a conta nova como autora e o e-mail, sem token nem senha.

## Redefinição de senha

- `POST /api/v1/accounts/:id/reset-link` pede `accounts.manage` e todas as permissões do cargo da conta; para a própria conta é 409 (ela
  troca a senha pela conta). Devolve `{ token, expiresAt }` uma vez só; a tela monta `<endereço público>/redefinir#<token>`. Gerar outro
  revoga o anterior.
- Vale por 24 horas, uma vez só.
- No uso, a API reconfere quem gerou o link: ele ainda existe, está ligado e cobre as permissões do cargo **atual** da conta (se o
  cargo da conta passou a ter permissão que quem gerou não tem, o link morre). Não passando, a resposta é a de link inválido.
- `POST /api/v1/auth/reset/check` (`{ token }`) devolve `{ account }`, o usuário da conta, senão o e-mail.
- `POST /api/v1/auth/reset` (`{ token, password }`) troca a senha, desliga a troca pendente, consome o link e encerra todas as sessões
  da conta.
- Link desconhecido, vencido, usado, revogado ou de conta desligada: 404 `NOT_FOUND` com "Este link de redefinição não vale mais. Peça
  outro a quem administra o Friend Cine."
- A atividade registra `account`, `update` ao gerar (autor quem gerou) e ao usar (autor a própria conta), sem token.

## Endereço público nos links

Os links de convite, de redefinição e de compartilhar sala saem com o endereço que a API devolve em `publicUrl` (`GET /api/v1/auth/me`, com
ou sem sessão, como `mail`), vindo de `PUBLIC_URL` no `.env`; sem ele (`publicUrl: null`), saem com o endereço da aba, como antes. Quem gera
o convite pela rede local entrega, assim, um link que abre de fora. `PUBLIC_URL` aceita só a origem (`https://cine.exemplo.com` ou
`http://192.168.2.14:4000`): caminho, barra no fim, usuário, senha ou outro esquema recusam a subida. O token segue no fragmento (`#`).

## Envio de e-mail

A porta existe (`apps/api/src/mail`), desligada: sem `MAIL_DRIVER` (o padrão) o servidor não envia e-mail, e `GET /api/v1/auth/me` diz
`mail: false`. Nenhum driver existe ainda, então qualquer outro valor recusa a subida com `MAIL_DRIVER "<valor>" ainda não existe: deixe
vazio`. Os textos do convite e da redefinição já estão escritos (`inviteMail`, `resetMail`); o botão "Enviar por e-mail" e o "Esqueci a
senha" com formulário chegam com o driver de SMTP.

## Conferência depois de publicar

Publicar fecha o site para quem não tem conta. Depois de publicar:

1. Entre com a conta `admin` (pelo usuário) e troque a senha, se ainda for a primeira vez.
2. Se quiser, ponha o seu e-mail em `/admin/contas`: a conta passa a entrar também por ele.
3. Em `/admin/convites`, gere um convite, copie o link e abra numa janela anônima.
4. Crie a conta: ela deve ir ao Início, sem o link "Administração".
5. Numa janela anônima sem sessão, abra qualquer tela do site (por exemplo `/salas`): deve levar ao login e voltar à tela depois de entrar.
6. Confira que o Chromecast ainda toca (o roteiro está em [instalação](../instalacao.md#conferência-com-o-chromecast)): o vídeo agora pede link assinado.
7. Mande os convites. Se perder o acesso, no servidor: `npm run admin:repor`.

A migração `0011` não tem volta: a cópia do banco feita antes de publicar (`db:copiar` ou `db:ensaio`) é o caminho de retorno.

## O que ainda não existe

- Um link de vídeo copiado vale para quem o receber até vencer ou até a sessão de quem o pediu ser revogada (ver [mídia](../midia.md#limites-que-continuam)).
- Envio de e-mail (ver acima).
- Sessão encerrada pelo administrador derruba os sockets (salas e fila ao vivo) em até um minuto, não na hora.
- Atrás de um proxy que não seja o túnel da Cloudflare com `TRUST_CF_CONNECTING_IP=true`, todos os visitantes contam como um endereço
  só no limite de tentativas.
