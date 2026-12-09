# Área administrativa e login

O Friend Cine separa o **uso** (assistir, salas e chat, com apelido e sem conta) da **administração** (tudo o que muda o acervo ou o
servidor, com conta e sessão). Este arquivo descreve a parte da API; as telas estão em [telas](web-telas.md).

## Contas, cargos e permissões

- Uma **conta** tem usuário (minúsculo, único), nome mostrado, senha (`scrypt`, nunca devolvida) e um **cargo**.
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

Ninguém concede nem mexe em permissão que a própria conta não tem: para atribuir um cargo, editar um cargo ou mexer numa conta, quem pede
precisa ter todas as permissões envolvidas.

## A primeira conta

Na primeira subida, se não existe conta nenhuma, a API cria a conta `ADMIN_USERNAME` com a senha `ADMIN_PASSWORD` (padrão `admin` e
`admin`), no cargo `admin`, com **troca de senha obrigatória**: até trocar, a sessão só consegue ler a própria conta, trocar a senha e
sair. A senha nova tem no mínimo 8 caracteres e não pode ser `admin` nem a atual.

Quem ficou trancado fora roda, no servidor, `npm run admin:repor`: repõe a senha do administrador para a do `.env`, religa a conta,
devolve o cargo `admin`, encerra as sessões dela e liga a troca obrigatória.

## Sessão

- `POST /api/v1/auth/login` (`{ username, password }`) abre a sessão e grava o cookie `fc_session`: `HttpOnly`, `SameSite=Lax`,
  `Path=/`, 30 dias, renovado pelo uso. `Secure` entra quando o pedido chegou por HTTPS (atrás do túnel vale o `X-Forwarded-Proto`,
  com a mesma regra de confiança de `TRUST_CF_CONNECTING_IP`).
- O banco guarda só o SHA-256 do token.
- `GET /api/v1/auth/me` devolve `{ account }`, com conta nula quando não há sessão (sempre 200).
- `POST /api/v1/auth/password` (`{ current, next }`) troca a senha e encerra as outras sessões da conta.
- `POST /api/v1/auth/logout` encerra a sessão.
- Senha errada, usuário que não existe e conta desligada respondem a mesma mensagem (401).
- Tentativas erradas são contadas por endereço (espera que dobra até 60 s) e por usuário (até 5 s); passou do limite, 429 com
  `Retry-After`. A contagem fica só na memória do processo.

## A guarda

Cada rota declara a permissão que exige, ou que é aberta. A conferência roda antes de ler o corpo do pedido:

- sem sessão: 401 `UNAUTHORIZED`;
- com troca de senha pendente, ou sem a permissão: 403 `FORBIDDEN`;
- escrita vinda de outra origem (`Origin` diferente do host): 403.

Uma rota de escrita sem declaração impede o servidor de subir, e um teste confere a tabela inteira de rotas.

Continuam abertos, sem sessão: as leituras do catálogo, as imagens, os vídeos (`/media`), as salas (criar, entrar, fechar e o socket
`/rooms`, com apelido) e `GET /api/v1/health`.

O envio de arquivos (`/uploads`) pede sessão em todos os métodos: `incoming.manage` para arquivo novo, `media.manage` para arquivo
próprio ou troca da original. A fila ao vivo (socket `/jobs`) pede sessão com `queue.manage` na conexão e reconfere a cada minuto.

Nas rotas guardadas, quem fez é a conta da sessão (a Atividade guarda a conta); o apelido só vale nas salas.

## Cadastros

Todos pedem `accounts.manage`, menos as configurações (`settings.manage`).

| Rota | Função |
|---|---|
| `GET /api/v1/accounts` | lista as contas |
| `POST /api/v1/accounts` | cria (`username`, `displayName?`, `password`, `roleId`); nasce com troca de senha obrigatória |
| `PATCH /api/v1/accounts/:id` | nome mostrado, cargo, ligar ou desligar (`disabled`) |
| `POST /api/v1/accounts/:id/password` | repõe a senha de outra conta, com troca obrigatória |
| `DELETE /api/v1/accounts/:id/sessions` | encerra as sessões da conta |
| `GET /api/v1/roles` | lista os cargos, com as permissões e quantas contas usam |
| `POST /api/v1/roles`, `PATCH /api/v1/roles/:id`, `DELETE /api/v1/roles/:id` | cria, edita e apaga cargo |
| `GET /api/v1/sessions` | sessões abertas de todas as contas (a de quem pede vem marcada) |
| `DELETE /api/v1/sessions/:id` | encerra uma sessão |
| `GET /api/v1/settings`, `PATCH /api/v1/settings/:key` | lista e altera configurações |

Recusas com 409: tirar a última conta ligada com `accounts.manage` (desligando, trocando o cargo ou tirando a permissão do cargo),
desligar a própria conta, repor a própria senha por aqui, renomear ou apagar cargo de sistema, tirar permissão do `admin`, apagar cargo
em uso, usuário repetido. Desligar uma conta ou repor a senha encerra as sessões dela. Não há rota de apagar conta.

As configurações válidas ficam num registro no código (chave, formato do valor, padrão e descrição); chave fora dele é 404. Hoje o
registro está vazio: a tabela e as rotas existem para as regras que vierem.

## O que ainda não existe

- Conta de usuário comum: o `/login` é só da administração.
- Sessão encerrada pelo administrador derruba a fila ao vivo em até um minuto, não na hora.
- Atrás de um proxy que não seja o túnel da Cloudflare com `TRUST_CF_CONNECTING_IP=true`, todos os visitantes contam como um endereço
  só no limite de tentativas.
