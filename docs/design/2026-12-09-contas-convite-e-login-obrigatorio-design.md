# Contas por convite e login obrigatório

Primeira frente do ramo `dev/plataforma`. Estado: aprovado pelo dono em 2026-12-09.
Continua `docs/design/2026-12-08-admin-e-login-design.md`, que deixou "cadastro, login e perfil de usuário
comum" para depois. As frentes seguintes do ramo têm desenho próprio: o progresso de quem assiste no
servidor (`docs/backlog.md`) e a mídia servida pelo servidor em Go (`docs/design/2026-12-08-servidor-de-midia-design.md`).

## Por quê

Hoje qualquer pessoa que abre o endereço assiste, e quem assiste é só um apelido digitado. Sem conta não
há como saber quem viu o quê, levar o progresso de um aparelho para outro, nem fechar o site para quem não
foi chamado. O dono quer que só entre quem ele convidou, e que cada pessoa tenha a própria conta.

## O que o dono decidiu (2026-12-09)

- A API continua em TypeScript. Em Go ficam o servidor de mídia e o trabalhador.
- Registro simples: e-mail e a senha duas vezes.
- Só entra quem recebeu convite. O convite é gerado no `/admin` para um e-mail, e como não há SMTP o
  admin copia o link por um botão e manda por onde quiser.
- Conta obrigatória: sem login não se assiste nem se entra em sala.
- Deixar tudo preparado para enviar e-mail, sem enviar ainda.
- Só convida quem tem permissão para isso.
- Depois do login, quem administra vai para o `/admin`; quem só tem conta fica no site, com a gestão da
  própria conta. O admin que volta ao site vê a conta dele lá.

## Objetivos

- Convite por e-mail com link de uso único, copiável.
- Registro pelo link, com o e-mail já preenchido e travado.
- Login por e-mail (e por nome de usuário, para as contas que já existem).
- Página da conta no site: nome, senha, aparelhos conectados, sair.
- O site inteiro atrás do login: catálogo, salas e os dois sockets.
- Redefinição de senha por link, gerado pelo admin.
- Uma porta de envio de e-mail pronta, desligada por padrão.

## Fora desta frente

- Enviar e-mail de verdade (driver SMTP e a dependência dele). Entra quando houver um servidor de e-mail.
- Confirmação do endereço de e-mail, login por terceiros, dois fatores.
- Progresso de quem assiste no servidor (frente seguinte).
- Link assinado para o vídeo (frente da mídia). Ver "O que continua aberto".
- Apagar conta. A conta se desliga, como hoje.
- A pessoa trocar o próprio e-mail.

## O que faria desta frente um fracasso

- O dono ficar trancado para fora do próprio site depois da publicação.
- Convite ou link de redefinição aparecendo em log, em atividade ou em resposta de listagem.
- Dar para descobrir quais e-mails têm conta (pelo login, pelo registro ou pela conferência do convite).
- Um convite dar à pessoa mais do que quem convidou pode.
- Uma rota nova nascer aberta sem ninguém ter decidido isso.

## Caminhos considerados

1. **Estender as contas que já existem (escolhido).** A tabela `accounts`, os cargos, as sessões em cookie
   e a guarda global já estão em produção. A conta ganha e-mail, nasce um cargo sem permissão nenhuma
   para quem só assiste, e a guarda passa a exigir sessão por padrão. Um mecanismo só de sessão, de limite
   de tentativas e de senha.
2. **Tabela própria para o usuário comum, separada das contas do admin.** Separa os dois mundos, mas
   duplica login, sessão, limite de tentativas e troca de senha, e o admin que volta ao site precisaria
   de duas contas. O dono pediu o contrário.
3. **Uma senha única do site, sem contas.** Fecha o site com quase nada de código, mas não dá conta por
   pessoa, e o progresso no servidor depende dela.

O dono deixou o "como" comigo; sigo o caminho 1.

## Como funciona

### Conta

- `accounts.email`: novo, único, opcional, sempre em minúsculas. `accounts.username` passa a ser
  opcional. Toda conta tem ao menos um dos dois. A conta `admin` de hoje continua só com o nome de usuário.
- O cargo de sistema **Usuário** (`user`, sem nenhuma permissão) já existe (`apps/api/src/auth/seed.ts`) e
  é o cargo padrão do convite. Não nasce cargo novo.
- O e-mail de uma conta é definido no convite. Em `/admin/contas`, quem tem `accounts.manage` põe ou troca
  o e-mail de uma conta (é assim que a conta `admin` de hoje ganha o dela, se o dono quiser).
- Tudo que hoje supõe `username` preenchido passa a mostrar o e-mail quando ele falta: os esquemas de conta
  e de sessão em `packages/shared/src/domain/auth.ts`, as listas e os resumos de atividade de
  `apps/api/src/admin/accounts.ts` e `admin/sessions.ts`, e as telas de contas do `/admin`.
- O nome de exibição nasce da parte do e-mail antes do `@` (cortada em 32) e a pessoa troca na página da
  conta. É ele que aparece nas salas e na atividade. Não precisa ser único, como o apelido de hoje.
- A regra da senha é a que já existe (`NewPasswordSchema`: mínimo de 8).

### Convite

- Permissão nova, `invites.manage` (a 12ª). Entra em `PERMISSIONS`, e o cargo Administrador a recebe na
  subida, como as outras (os cargos e as permissões de sistema nascem em `seed.ts`, não na migração).
- Quem só tem `invites.manage` convida para o cargo Usuário. Escolher outro cargo pede também
  `accounts.manage`, que é a permissão da lista de cargos.
- No `/admin/convites`: lista (e-mail, cargo, quem convidou, validade, estado: pendente, usado, vencido,
  revogado), "Convidar" (e-mail e cargo, Usuário por padrão), "Revogar" e "Gerar de novo".
- Ao criar, a API devolve o link **uma vez**. A tela mostra o link com o botão "Copiar convite". No banco
  fica só o SHA-256 do token, como nas sessões; a lista nunca devolve o link. Perdeu o link: "Gerar de
  novo" revoga o anterior e cria outro.
- O link é `<origem do site>/convite#<token>`. O token vai depois do `#`, que o navegador não manda ao
  servidor, então ele não entra em log de acesso. A origem é a da aba de quem gerou (LAN ou túnel).
- Validade de 7 dias, uso único, preso ao e-mail.
- Convidar para um cargo segue a regra de `requireAll` (`apps/api/src/admin/accounts.ts`): ninguém
  convida para um cargo com permissão que não tem.
- E-mail que já tem conta: 409 na criação do convite (quem cria tem permissão; isso não vaza para fora).
- Convite novo para um e-mail com convite pendente revoga o anterior.
- A lista mostra todos os convites, inclusive usados, vencidos e revogados.
- Criar, revogar e usar convite entram na atividade, com o e-mail e sem o token.

### Registro

- `/convite#<token>`: a tela confere o token (`POST`, com o token no corpo) e mostra o e-mail travado e
  dois campos de senha. Token inválido, vencido, usado ou revogado dão a mesma tela: "Este convite não
  vale mais. Peça outro a quem te convidou."
- A conferência das duas senhas iguais é da tela; a API recebe o token e a senha.
- Registrar cria a conta, marca o convite como usado na mesma transação e já abre a sessão. O convite é
  consumido por uma atualização condicional (não usado, não revogado, não vencido) que precisa mudar
  exatamente uma linha, para dois pedidos simultâneos não criarem duas contas.
- No registro a API reconfere o cargo do convite contra quem convidou: se o cargo ganhou permissão que essa
  pessoa não tem, ou ela foi desligada, o convite vale como inválido.
- Qualquer falha do registro (inclusive e-mail que virou conta no meio do caminho) dá a mesma resposta do
  convite inválido.
- A tela apaga o token do endereço assim que o lê. Aberta com uma sessão ativa, oferece "sair e continuar".
- As duas rotas (conferir e registrar) passam pelo limite de tentativas por endereço que o login já usa.

### Login

- O campo vira "E-mail ou usuário". Com `@` procura pelo e-mail; sem, pelo nome de usuário. Continua
  valendo a regra de só procurar no banco o que tem o formato certo, e a mesma resposta para "não existe"
  e "senha errada".
- O limite de tentativas precisa de ajuste: hoje todo texto fora do formato de usuário cai na mesma chave
  (`apps/api/src/auth/routes.ts`), então cinco erros com e-mails quaisquer travariam o login por e-mail de
  todo mundo. O e-mail de formato válido ganha chave própria, e o campo do login passa a aceitar o tamanho
  de um e-mail.
- Depois de entrar: vai para o `next` seguro, se houver; senão, quem tem alguma área do `/admin` além do
  painel vai para o `/admin`, e os demais para o Início. `canOpen` para o painel responde sim a qualquer
  conta (`apps/web/src/lib/admin/nav.ts`), então a pergunta certa é se sobra algum item em `visibleNav`
  fora o painel. Vale a mesma regra para o atalho "Administração" do cabeçalho, que hoje aparece para
  qualquer conta, e quem não tem área nenhuma e abre `/admin` volta para o Início.
- `safeNext` (`apps/web/src/lib/auth/session.ts`) hoje só aceita caminhos do `/admin`; passa a aceitar
  qualquer caminho do próprio site.
- "Esqueci a senha", na tela de login, sem envio de e-mail: explica que quem convidou gera um link de
  redefinição.

### Redefinição de senha

- Em `/admin/contas`, ao lado do "Repor senha" que já existe: "Gerar link de redefinição". Pede
  `accounts.manage` e segue `requireAll`. Devolve o link uma vez, com botão de copiar.
- `/redefinir#<token>`: senha duas vezes. Validade de 24 horas, uso único. Usar o link encerra todas as
  sessões da conta. Ninguém gera link para a própria conta: quem está logado troca a senha na conta.
- Convite e redefinição são a mesma tabela (`account_tokens`, com o tipo), porque são a mesma coisa: um
  token de uso único, com validade, guardado como hash.

### Página da conta (`/conta`)

- Nome de exibição (editável), e-mail (só leitura; conta sem e-mail mostra o nome de usuário), trocar senha, aparelhos conectados (as próprias
  sessões, com "encerrar" nas outras) e sair.
- O cabeçalho do site mostra a conta no lugar do apelido. Quem abre alguma área do `/admin` vê ali o
  atalho "Administração".
- O pedido de apelido e o apelido guardado no navegador deixam de existir.

### O site atrás do login

A guarda global inverte o padrão: **toda rota exige sessão**, a não ser que declare que é pública.
`config.open` (rota de escrita sem sessão) passa a se chamar `config.public` e vale para leitura também.
O teste de mundo fechado troca a lista `LEITURAS_ABERTAS` pela lista fechada das públicas.

Pontos de entrada, por tipo:

| Entrada | Hoje | Depois |
|---|---|---|
| `GET /api/v1/health`, `GET /api/v1/auth/me` | abertas | públicas |
| `POST /auth/login`, conferir convite, registrar, conferir e usar redefinição | login aberto; o resto é novo | públicas, com limite de tentativas |
| Leituras do catálogo (títulos, temporadas, pessoas, coleções, categorias, gêneros, tags) | abertas | sessão |
| `GET /playables/:id`, `/playables/:id/next` | abertas | sessão |
| `GET /rooms`, `/rooms/:id` e as escritas das salas que hoje são `open` | abertas | sessão |
| Rotas com `permission` | sessão e permissão | igual |
| Envio retomável (tus) | permissão | igual |
| Socket `/rooms` | sem sessão; o apelido vem do cliente | sessão no aperto de mão; o nome vem da conta; reconferência a cada 60 s, como o `/jobs` |
| Socket `/jobs` | sessão e `queue.manage` | igual |
| Arquivos do site (a SPA) | abertos | abertos: sem eles não há tela de login |
| `/images/*` | abertas | sessão, com cache `private` |
| Documentação da API (`/api/docs`) | permissão | igual |
| `master.m3u8` dos playables e `/media/*` | abertos | **continuam abertos nesta frente** (ver abaixo) |

- A conferência é feita em cada pedido, não no registro da rota: a documentação da API muda a configuração
  das rotas dela depois de registradas. Os arquivos do site, servidos por `@fastify/static`, declaram que
  são públicos sem perder a resposta da SPA para caminho desconhecido (`apps/api/src/app.ts`).
- Troca de senha pendente (`mustChangePassword`) passa a barrar tudo menos as rotas de autenticação, nos
  pedidos e nos dois sockets. Hoje só `requirePermission` a confere, e as leituras abertas passam.
- O apelido do cabeçalho `x-actor` deixa de existir nos dois lados. Na API o leem `actorOf`
  (`apps/api/src/auth/guard.ts`) e, direto, as rotas das salas (`apps/api/src/rooms/routes.ts`); na web,
  `lib/api.ts`, `lib/editor/upload.ts` e `lib/auth/actor.ts`; e o roteiro de fumaça. Quem fez é sempre a conta.
- O socket `/rooms` ganha a conferência de origem que só o `/jobs` tem; a guarda do `/jobs` vira função
  comum aos dois.
- Na web, sem sessão, qualquer página leva a `/login?next=...`. `/login`, `/convite` e `/redefinir` são as
  únicas telas sem sessão.

### O que continua aberto (decisão minha, para o dono conferir)

O Chromecast busca a playlist e tudo que está em `/media` (pedaços, áudios e legendas) direto no servidor,
e não manda o cookie da sessão. Ele não busca `/images` (`apps/web/src/lib/player/cast.ts` só entrega o
endereço da playlist e o título), então as imagens fecham já. Fechar a playlist e `/media` agora quebraria
o "transmitir para a TV": as duas ficam abertas nesta frente, e a frente da mídia as fecha com link assinado.

Custo enquanto isso: quem não tem conta não vê catálogo nem sala, mas quem adivinhar o número de um vídeo
ainda consegue baixá-lo pelo endereço direto. A alternativa é fechar já e ficar sem Chromecast até a
frente da mídia entrar.

### Envio de e-mail, preparado e desligado

- `apps/api/src/mail/`: uma interface de envio (`send({ to, subject, text })`) e os textos do convite e da
  redefinição, em português, com teste. Sem `MAIL_DRIVER` no ambiente não há envio.
- `GET /auth/me` passa a dizer se o envio está ligado. Com ele ligado, as telas do admin ganham "Enviar por
  e-mail" ao lado de "Copiar", e o "Esqueci a senha" vira um formulário. Desligado, nada disso aparece.
- Nenhuma dependência nova nesta frente. O driver SMTP é uma frente pequena depois, e a instalação da
  biblioteca será perguntada antes.

### Banco

Migração `0011`, nos dois bancos:

- `accounts`: `email` (único, opcional, com a mesma trava de minúsculas que o `username` ganhou na `0010`),
  `username` vira opcional. No SQLite isso recria a tabela.
- `account_tokens`: tipo (convite ou redefinição), e-mail, conta (na redefinição), cargo (no convite),
  hash do token (único), quem criou, validade, usado em, revogado em.
- A migração ganha um teste próprio, no molde do da `0010`, rodado também no MariaDB local.
- A atividade não muda de forma; só ganha a entidade `invite`.

### Publicação

Publicar fecha o site para todo mundo que não tem conta, e hoje só existe a conta `admin`. A ordem é:
publicar, o dono entra, gera os convites e manda. As salas abertas caem no reinício, como em todo deploy.
O progresso que cada pessoa tem no navegador continua lá; a frente seguinte o leva para a conta.
Se o dono perder o acesso, `npm run admin:repor` continua valendo.

## Etapas (viram o plano)

1. API: banco, convites, registro, redefinição e a porta de e-mail.
2. API: o site atrás do login (guarda, sockets, teste de mundo fechado).
3. Web: login por e-mail, registro, redefinição, página da conta, redirecionamentos e o fim do apelido.
4. Admin: convites e link de redefinição.
5. Simulado (um tratador por rota nova do contrato), roteiro de fumaça, documentação e roteiro de
   conferência.

Nada disso se publica pela metade: as cinco etapas vão juntas.

## Fica para quem constrói

- Nomes das rotas novas e dos esquemas em `packages/shared`.
- Formato e tamanho do token (no mínimo 32 bytes aleatórios).
- Desenho das telas novas, dentro do sistema visual que o site já tem.
- Como a lista de convites pagina e ordena.

## Para as frentes seguintes

- **Progresso no servidor:** tabela por conta e vídeo; o que está no navegador sobe no primeiro login.
- **Mídia:** a API assina os links, o player troca de origem, e as três rotas abertas acima se fecham.
  O núcleo em Go já está no ramo. Rodando os testes dele nesta máquina (Go 1.27.4, Windows), um falha
  sempre: `TestRevogarComTokenNoCache`, em "revogação encurtada". Fica para apurar no começo dessa frente.
