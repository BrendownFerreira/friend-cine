# Assistir sozinho e sala que continua

Data: 2026-12-07 · Status: aprovado pelo dono em 2026-12-07

## Por quê

Hoje todo botão de play diz "Assistir junto" e abre a criação de sala: o site obriga a montar uma sala para
ver qualquer coisa. O dono quer que assistir sozinho seja o caminho normal e a sala seja escolha, "assim não
ofendemos ou presupomos que alguem sempre vai ter outra pessoa". E quer que a sala não morra quando o vídeo
acaba: "termina uma sala, assistiram, e ai? tem que voltar abrir uma nova sala". A sala precisa oferecer o
que vem a seguir (sugestões, catálogo) e deixar o grupo escolher junto, "para melhorar a experiencia e
interatividade na ferramenta".

São duas frentes, que este desenho cobre juntas porque dividem a tela do fim do vídeo:

- **Frente A, assistir sozinho:** tela própria de assistir, "Abrir como sala" no meio do vídeo, e continuar
  de onde parou.
- **Frente B, sala que continua:** a sala troca de vídeo sem ser recriada, com sugestões do grupo, catálogo
  dentro da sala e próximo episódio automático.

## Decisões do dono (2026-12-07, ao pé da letra no essencial)

- Botão "só de assistir"; "ao ir para tela de assistir ter opção de abrir como sala"; e também poder já
  iniciar como sala. Os dois caminhos.
- Na sala, "quem controla escolhe, e quem nao controla pode sugerir e quem controla confirma".
- Trocar no meio do filme: "pode, sem confirmação, pq se alguem nao está com controle remoto, ou longe ou foi
  em um banheiro facilita quem tem controle nao ficar travado".
- Fim de episódio, sozinho ou na sala: contagem de 10 s para o próximo, cancelável.
- Sozinho, lembrar onde parou: sim, salvo no navegador.
- Sugestão: cartão no chat e também na tela do fim.
- Abordagem da frente A: tela própria de assistir (e não sala escondida).
- Descrição da frente A aprovada como escrita na conversa ("Está certo"), incluindo as partes que eram
  proposta: rota `/assistir/<vídeo>`, sala nascendo pausada na posição atual com a janela de compartilhar
  aberta, "Continuar" no botão principal, ~95% conta como visto, a sala não salva posição, clique no cartão
  de episódio faz Assistir, destaque da home troca para "Assistir".

## Metas, não-metas e antimetas

- Meta: ver qualquer vídeo sem criar sala; virar sala a qualquer momento; sala que segue de vídeo em vídeo
  com o grupo sugerindo; maratona de série com contagem; continuar de onde parou no mesmo navegador.
- Não-meta: progresso entre aparelhos ou por pessoa no servidor (não há login); votação; fila longa de
  vídeos ("playlist"); barra de progresso nos cartões de episódio; marcar visto à mão.
- Antimeta: assistir sozinho depender do servidor de tempo real ou criar sala por baixo; a troca de vídeo
  deixar alguém da sala para trás (vídeo antigo tocando, ou começando sem esperar quem carrega); senha ou
  chave de dono aparecer em log, URL, Atividade ou resposta (regra que já vale para salas).

## Restrições

- Sem migração de banco: tudo o que é novo vive na memória da sala (servidor) ou no `localStorage`
  (navegador). Nada de `db:migracao`.
- Sala continua só em memória (`apps/api/src/rooms/registry.ts`); reiniciar a API fecha as salas, como hoje.
- A frente A mexe na página do título e no `EpisodeCard`, que a execução do plano de episódios pelo TMDB
  (`docs/planos/2026-12-07-episodios-tmdb.md`) está mudando. A frente A só começa com esse trabalho na main.
- Textos de tela em português; checkout com CRLF (editar preservando o fim de linha).
- Testes de banco só no MariaDB local de teste (`DB_TEST_*`); nunca subir a API com o `.env` da produção.

## Abordagens consideradas

**Frente A**

1. **Tela própria de assistir, só no navegador (escolhida pelo dono).** `/assistir/<playableId>` com o mesmo
   player, sem tempo real. "Abrir como sala" cria a sala na posição atual e leva a `/sala/<id>`. Custo: o
   player recarrega na passagem (alguns segundos, uma vez).
2. **Sozinho como sala escondida.** Passagem perfeita para sala, mas cada sessão sozinho vira sala no
   servidor (timer de sala vazia, "Sala criada" na Atividade, dependência do tempo real). Contraria o motivo
   do pedido.
3. **Mesmo player vivo trocando de endereço.** Evita só a recarga, com muito mais complexidade. Descartada.

**Frente B** (um caminho sensato)

- **Eventos novos no tempo real (escolhida):** trocar (quem controla), sugerir (todos), fim do vídeo e
  cancelar contagem, todos pelo canal `/rooms`.
- Descartada: fechar a sala e abrir outra a cada vídeo (perde chat, quebra o link compartilhado, pede a senha
  de novo).
- Descartada: trocar por rota REST (a API não sabe quem controla; o controle é de quem está conectado).

## Desenho

### Peça comum: o que vem a seguir

- **Próximo episódio (servidor).** Uma função `nextEpisode(db, playableId)` na API devolve o episódio
  seguinte do mesmo título, na ordem (temporada, número), ou nada se o vídeo não é episódio ou é o último.
  A temporada 0 (especiais) fica fora, salvo quando o vídeo atual já é da temporada 0 (aí segue dentro dela).
  O seguinte é sempre o imediatamente próximo, nunca pula: se ele não tem arquivo ou não tem versão pronta,
  volta marcado como não pronto. "Pronto" é a mesma condição do master: uma versão com `state = 'ready'` e
  `hlsDir` preenchido (`apps/api/src/media/service.ts:377-393`).
- **Rota nova:** `GET /api/v1/playables/:id/next` →
  `{ next: { episodeId, label: "T2:E1", name, playableId: number | null, ready: boolean } | null }`.
  Usada pela tela de assistir sozinho e pela página do título; a sala usa a mesma função direto.
- **Tela do fim (componente web, construído na frente B, reaproveitado na A).** Aparece sobre o player
  escurecido quando o vídeo acaba. Mostra, nesta ordem: o próximo episódio (com contagem quando há e está
  pronto; com o aviso "T1:E4 ainda não está pronto" ou "ainda não está no acervo" quando não), as sugestões
  abertas da sala (só na sala), os títulos das coleções do título atual, os "Parecidos" (`getSimilar`),
  "Assistir de novo" e "Procurar no catálogo". A interface do componente aceita sala e sozinho: sugestões e
  "Sugerir" são opcionais; quem usa decide o que o botão de cada item faz.
- **Quais coleções (decisão minha, a conferir):** só as de tipo `saga` e `franchise`
  (`packages/shared/src/domain/enums.ts:39`); `universe`, `theme` e `studio` são largas demais para "o que vem a
  seguir". Primeiro, em destaque, o título que vem logo depois do atual na ordem da coleção (a continuação);
  depois os outros, na ordem da coleção, sem o atual. A página do título continua com todos os trilhos de
  coleção como hoje.
- **Aviso de fim do player:** o adaptador do player (`PlayerAdapter`, `apps/web/src/lib/sync/room-sync.ts:15-23`)
  ganha o evento `ended`. Hoje nenhum código escuta o fim do vídeo.

### Frente B: sala que continua

**Regra de quem faz o quê** (a de `canControl`, `packages/shared/src/domain/room.ts:56-59`):

- Quem controla (todos com os controles liberados, que é o padrão; só o dono com eles travados; todos se o
  dono não está na sala) **troca direto**, a qualquer momento, sem confirmação.
- Qualquer membro **sugere**. Quem controla também pode sugerir.
- Sugestão vira **cartão no chat** ("Ana sugeriu Duna (1984)"), com "Começar" para quem controla. As
  sugestões abertas desde o início do vídeo atual também aparecem no topo da tela do fim.

**Contrato (`packages/shared`)**

- Eventos do cliente: `room:switch {playableId}`, `room:suggest {playableId}`, `room:ended {}`,
  `room:upnext-cancel {}`.
- Evento do servidor: `room:switched {room}` (a sala com o vídeo novo: `playableId`, `titleName`,
  `episodeLabel`, `posterUrl` atualizados).
- `RoomState` ganha `finished: boolean` (o vídeo atual acabou) e
  `upNext: { playableId, label, at } | null` (`at` = instante no relógio do servidor em que a troca
  automática acontece).
- `ChatMessage` ganha `suggestion?: { playableId, titleName, episodeLabel, posterUrl }`; o `text` continua
  preenchido ("sugeriu Duna (1984)") para quem só lê texto.
- O `room:welcome` ganha `suggestions` (as abertas), para quem entra depois ver a tela do fim completa.
- Erros novos: vídeo não encontrado, e vídeo sem versão pronta ("Este vídeo ainda não tem uma versão
  pronta"), para troca e sugestão.

**Servidor**

- A busca dos dados de um vídeo para a sala (nome do título, rótulo do episódio, cartaz), hoje dentro de
  `createRoom` (`apps/api/src/rooms/routes.ts:36-47`), vira uma função reaproveitada por criar, trocar e
  sugerir.
- Os eventos novos precisam do banco; o registro continua sem banco. A camada do socket
  (`apps/api/src/rooms/socket.ts`) consulta e passa o resultado ao registro. Erro de banco num handler
  assíncrono vira `INTERNAL`, sem derrubar nada (hoje o `on()` só protege código síncrono).
- **Trocar:** confere quem controla; troca os dados do vídeo; zera a posição; todos começam juntos do 0:00,
  esperando cada um carregar (a espera coletiva que já existe, com o limite de 15 s por pessoa,
  `registry.ts:4` e `219-246`); limpa sugestões, fim e contagem; avisa `room:switched` e o estado novo.
  Trocar para o mesmo vídeo vale (recomeça). `closeByPlayable` já usa o vídeo atual (`registry.ts:284-288`),
  então apagar o vídeo novo fecha a sala certa.
- **Sugerir:** qualquer membro; divide o limite do chat (5 a cada 10 s); a mesma sugestão repetida não
  duplica a lista; no máximo 10 abertas (sai a mais antiga).
- **Fim do vídeo:** o primeiro `room:ended` aceito marca `finished`. Aceito só se a posição da sala está a até
  10 s da duração do vídeo (`Source.duration`, `apps/api/prisma/schema.prisma:189`); sem duração conhecida,
  só quem controla avisa e só depois de 10 s de posição (`ENDED_SLACK_S`). Se o próximo episódio existe e está pronto, o servidor arma a contagem de 10 s e, ao fim, troca
  sozinho (sem conferir quem controla: é a sala que troca). Avisos repetidos de outros membros não armam outra
  contagem.
- **Ao aceitar o fim**, o relógio da sala para no fim (pausado). Hoje ele seguiria "tocando" além da duração,
  porque a pausa do fim não vira `room:pause`.
- **Cancelar contagem:** só quem controla.
- **Depois do fim (decisão minha, a conferir):** a tela do fim cobre o player. "Assistir de novo" (quem
  controla) é trocar para o mesmo vídeo. "Fechar" a tela do fim mostra o player parado no fim; quem controla
  pode recuar a barra para rever o final, e esse `room:seek` desfaz o `finished` e a contagem. O recomeço
  automático do navegador (dar play num vídeo terminado volta ao 0:00) não vira `room:play` nem `room:seek`;
  no servidor, `room:play` com a sala no fim não muda nada. Assim um toque acidental não recomeça o filme para
  todos.
- Timers da contagem limpos ao trocar, fechar a sala e no `dispose()`.
- Troca e sugestão não vão para a Atividade (são uso da sala, como play e pausa); criar e encerrar continuam
  indo.

**Tela da sala (`apps/web/src/routes/sala/[id]/+page.svelte`)**

- Ao receber `room:switched`: atualiza a sala, busca o vídeo novo (`getPlayable`) e troca a fonte do player
  **sem desmontá-lo**. O player já recarrega quando a fonte muda (`Player.svelte:221`), e o `onready` só
  dispara uma vez por montagem (`Player.svelte:79`, `133-134`), então a sincronia continua ligada ao mesmo
  adaptador.
- Terceira aba, **"A seguir"**, ao lado de Pessoas e Chat, alcançável durante o filme no celular, no desktop e
  na TV. Tem o próximo episódio, as sugestões abertas, coleção, "Parecidos" e uma busca no catálogo
  (`listTitles` com `q`, `packages/shared/src/api/routes.ts:199`). Escolher um filme age direto; escolher uma
  série abre a escolha de episódio ali mesmo (temporada e lista). O botão de cada item diz "Começar" para quem
  controla e "Sugerir" para quem não controla.
- Tela do fim sobre o player quando `finished`, com a contagem do `upNext` (o mesmo número para todos, pelo
  relógio do servidor que a sincronia já calcula) e "Cancelar" e "Começar agora" para quem controla.
- Cartão de sugestão no `Chat.svelte`.
- Quem cria a sala, pelo título ou por "Abrir como sala", chega com a janela de compartilhar aberta (ela já
  existe: `ShareDialog.svelte`, aberta hoje pelo `RoomHeader.svelte:48`).

### Frente A: assistir sozinho

**Página do título (`apps/web/src/routes/titulo/[id]/+page.svelte`)**

- Botão principal **"Assistir"** (filme) ou **"Assistir, T1:E1"** (série: o primeiro que dá para assistir,
  como hoje). Se há progresso salvo neste navegador: **"Continuar (1:12:40)"** ou **"Continuar, T1:E3"**. Se o
  último registrado foi visto até o fim (decisão minha, a conferir):
  - série com seguinte pronto, pela rota `next`: **"Assistir, T1:E4"**;
  - série com seguinte sem versão pronta ou fora do acervo: **"Assistir, T1:E4"** desabilitado, com o motivo
    ("Versões em preparo", como hoje, ou o texto de `missingEpisodeLabel` do plano de episódios: "Estreia em
    12 de janeiro de 2027", "Ainda não está no acervo"); a lista de episódios abaixo continua clicável;
  - série vista até o último episódio: **"Assistir de novo, T1:E1"**;
  - filme visto até o fim: **"Assistir de novo"**, do início.
- Ao lado, **"Assistir junto"**: o diálogo de sala que já existe (`WatchTogether.svelte`), para o mesmo vídeo do
  botão principal, começando do início (a sala é de todos; o progresso é só seu).
- Os motivos de botão desabilitado continuam como hoje.

**Tela de assistir (`/assistir/<playableId>`, rota nova)**

- Player com a fonte escolhida como na sala (`pickRoomSource`, `apps/web/src/lib/titulo/playable-state.ts:18-21`),
  sem chat, sem pessoas, sem tempo real. Sem versão pronta: o mesmo aviso da sala, com link para o título.
- Nome do título e do episódio, voltar, e **"Abrir como sala"**: abre o mesmo diálogo de sala (nome e senha
  opcional), cria a sala na posição atual do vídeo e leva a `/sala/<id>`. A sala nasce pausada nessa posição;
  ao fechar a janela de compartilhar, o vídeo volta a tocar.
- Para criar a sala na posição atual, `createRoom` ganha `startAt?: number` (segundos, ≥ 0;
  `packages/shared/src/api/routes.ts:384-388`).
- **Continuar de onde parou:** um registro por título no `localStorage`:
  `{ playableId, position, duration, updatedAt, finished }`. Gravado a cada poucos segundos tocando, na pausa e
  ao sair da página. A partir de ~95% da duração (ou no fim), `finished = true`. Ao abrir o mesmo vídeo com
  registro não visto, começa da posição salva, com "Começar do início" à vista por alguns segundos. Se o
  `localStorage` falha ou não existe, tudo funciona sem lembrar (como `apps/web/src/lib/nickname.ts`).
- **Fim do vídeo:** a tela do fim (sem sugestões da sala). Contagem de 10 s para o próximo episódio pronto,
  cancelável; escolher leva a `/assistir/<outro>`. "Assistir de novo" recomeça do 0:00. "Procurar no
  catálogo" leva a `/catalogo`.

**Outras telas**

- `EpisodeCard.svelte`: o clique leva a `/assistir/<playableId>`; o rótulo acessível vira
  "Assistir: episódio N, nome". O cartão não ganha segundo botão: para ver junto, abre e aperta "Abrir como
  sala", ou usa "Assistir junto" no topo.
- Destaque da home (`apps/web/src/lib/catalogo/Hero.svelte:28-30`): "Assistir junto" vira "Assistir" (o link
  continua indo para o título).
- Os textos de `/salas` e da faixa de salas da home que citam o botão "Assistir junto" continuam certos,
  porque o botão segue existindo.

## Pontos de atenção para quem constrói

- O navegador pausa o vídeo ao chegar ao fim e dispara `pause` antes de `ended`. A sincronia hoje manda
  `room:pause` em todo `pause`; com os controles travados, quem não é dono receberia "Só o dono da sala controla
  o vídeo agora" no fim de todo vídeo. A pausa do fim não pode virar `room:pause`.
- Com a sala pausada o vídeo não dispara `playing`, e é no `playing` que a sincronia avisa `room:ready`
  (`room-sync.ts:233-243`). A troca precisa de um jeito de cada um avisar que carregou, ou de começar tocando
  e deixar a espera coletiva agir.
- Dois membros mandando `room:ended` juntos: um fim só, uma contagem só.
- A sala pode fechar (vazia, encerrada, vídeo apagado) no meio da contagem: o timer some junto.
- Quem entra durante a tela do fim vê a mesma contagem e as mesmas sugestões (o `welcome` carrega `finished`,
  `upNext` e `suggestions`).
- Sugestão de um vídeo apagado depois: o "Começar" falha com a mensagem de vídeo não encontrado, sem quebrar
  a sala.
- O modo mock (`web-mock`, MSW em `apps/web/src/mocks/handlers.ts` e a sincronia local `apps/web/src/lib/sala/sync-stub.ts`)
  precisa simular troca, sugestão, fim e contagem: é nele que as telas são desenhadas e conferidas.
- `handlers.ts` também é mexido pela execução dos episódios; conflito ali é de linhas somadas, resolvido no
  merge.

## Por onde a sala muda de vídeo ou de estado (cada entrada e a regra dela)

| Entrada | Tipo | Quem pode | Efeito no fim e na contagem |
|---|---|---|---|
| `room:switch` | evento | quem controla | troca; limpa fim, contagem e sugestões |
| `room:suggest` | evento | qualquer membro | só soma sugestão e cartão no chat |
| `room:ended` | evento | qualquer membro, conferido pela duração; sem duração, só quem controla e depois de 10 s | marca fim; arma contagem se há próximo pronto |
| `room:upnext-cancel` | evento | quem controla | desarma a contagem; o fim continua |
| `room:seek` | evento | quem controla (como hoje) | desfaz fim e contagem |
| `room:play` | evento | quem controla (como hoje) | com a sala no fim, não muda nada |
| `room:pause`, `room:buffering`, `room:ready` | evento | como hoje | não mexem no fim |
| `room:join`, `room:chat`, `room:controls`, `time:ping` | evento | como hoje | não mexem no fim |
| `disconnect` | evento | — | sala vazia arma o fechamento de 60 s, que limpa a contagem |
| `POST /rooms` (`createRoom`) | REST | qualquer um | sala nova, opcionalmente em `startAt` |
| `DELETE /rooms/:id` (`closeRoom`) | REST | regra de hoje | fecha; limpa a contagem |
| apagar vídeo ou título | REST → `onPlayablesDeleted` (`apps/api/src/server.ts:55-57`) | quem edita o catálogo | fecha as salas cujo vídeo atual foi apagado; vídeo só sugerido ou na contagem falha ao trocar |
| contagem do próximo | timer | o servidor | troca sem conferir controle |
| espera de 15 s, fechamento de sala vazia | timer | o servidor | como hoje; fechar limpa a contagem |

## Ordem de construção

1. **Frente B primeiro**, já: contrato, servidor, rota `next`, evento `ended` no player, tela do fim, aba "A
   seguir", cartão de sugestão e janela de compartilhar ao chegar. Não toca nos arquivos da execução dos
   episódios, exceto `handlers.ts`.
2. **Frente A** quando a execução dos episódios estiver na main: rota `/assistir`, progresso no navegador,
   botões da página do título, `startAt` no `createRoom`, `EpisodeCard`, destaque da home. Reaproveita a tela
   do fim e o evento `ended` da frente B; se a B ainda não estiver na main, parte do ramo dela.
3. As telas novas (tela do fim, aba "A seguir", cartão no chat, tela de assistir, botões do título) passam
   por uma rodada própria de desenho e conferência de tela, seguindo o sistema visual que já existe
   (`docs/design/2026-12-05-web-sistema-visual.md`).

## Fica para quem constrói

- Visual e disposição das telas novas, dentro do sistema visual existente.
- Onde a aba "A seguir" fica no desktop, onde hoje Pessoas e Chat aparecem empilhados sem abas.
- Intervalo exato de gravação do progresso e por quanto tempo "Começar do início" fica à vista.
- Como o cliente avisa que carregou depois da troca (ver "Pontos de atenção").

## O que foi conferido no código (retrato `ca7093f`)

- O vídeo da sala só é definido ao criar: `registry.ts:104-108`; não há evento de troca (`RoomClientEvents`,
  `packages/shared/src/socket/events.ts:7-18`).
- Nenhum `ended` em `apps/web/src/lib/player` nem em `apps/web/src/lib/sala` (busca vazia); eventos do
  adaptador: `room-sync.ts:22`.
- Só a sala toca vídeo: as rotas do web são `atividade`, `catalogo`, `classificacao`, `colecao`, `colecoes`,
  `entrada`, `fila`, `sala`, `salas`, `titulo`; todo botão de play abre o `WatchTogether`
  (`titulo/[id]/+page.svelte:204-218`).
- O player recarrega ao trocar a fonte (`Player.svelte:217-225`) e chama `onready` uma vez por montagem
  (`Player.svelte:79`, `131-136`).
- Controles liberados por padrão: `registry.ts:116`; regra de controle: `room.ts:56-59`.
- Chat só com texto: `room.ts:25-32`; o `welcome` manda as últimas 20 mensagens (`registry.ts:7`, `156`).
- Duração por fonte: `Source.duration Float?` (`schema.prisma:189`).
- Já existem `getSimilar` (`routes.ts:306`), `getCollection` (`routes.ts:282`), `listSeasons`/`listEpisodes`
  (`routes.ts:212-219`) e `listTitles` com `q` (`routes.ts:199`).
- Nenhum progresso de vídeo guardado hoje: o `localStorage` do web guarda só o apelido (`nickname.ts:9`, `26`) e a
  chave do dono (`apps/web/src/lib/sala/owner.ts`).
- O relógio da sala nasce pausado (`registry.ts:110`): `startAt` só muda a posição inicial.
- A mídia e o `getPlayable` não pedem autorização: a tela de assistir sozinho não precisa de nada novo no servidor
  além da rota `next` e do `startAt`.
- As listas de salas buscam uma vez, sem repetição (`salas/+page.svelte:24`, `+page.svelte:49`): mostram o vídeo
  novo de uma sala ao recarregar.
