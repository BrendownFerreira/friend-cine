# Interface web: telas e player

Plano de origem: [docs/planos/2026-12-05-web-telas.md](../planos/2026-12-05-web-telas.md). Sistema visual: [web-sistema-visual](../design/2026-12-05-web-sistema-visual.md). Contratos: `packages/shared/src` (rotas em `api/routes*`).

Regras comuns: tudo por `apiCall`; imagens e mídia só pelas URLs que a API devolve; sockets por `connectSocket` (`jobsSocket` em `/jobs`); texto em pt-BR; tudo por teclado e setas; alvos de 44px ou mais; contraste AA; de 360px a 3840px. Estados de toda tela: carregando, vazio, erro (ver sistema visual). Sem apelido, o diálogo de apelido bloqueia a entrada.

## Fluxo principal

```mermaid
flowchart LR
  C["Início / e Catálogo /catalogo"] -->|"cartão"| T["Título /titulo/id"]
  T -->|"Assistir junto"| D{"Diálogo: nome da sala"}
  D -->|"Criar sala (createRoom)"| S["Sala /sala/id"]
  S -->|"Sair ou sala encerrada"| L["Salas /salas"]
  L -->|"Entrar"| S
  T -->|"Editar"| E["Editor /titulo/id/editar"]
  I["Entrada /entrada"] -->|"classificar"| T
```

## Sequência do player e da sincronia

O `Player` fala com o `<video>`; a sincronia só conhece o contrato `PlayerAdapter`, o que permite trocar a implementação local pela biblioteca da Sala sem mexer no player.

```mermaid
sequenceDiagram
  participant U as Pessoa
  participant P as Player
  participant A as PlayerAdapter
  participant R as createRoomSync
  participant K as Socket /rooms
  U->>P: toca em reproduzir
  P->>A: play()
  A->>A: video.play(), eventos play, pause, seeked
  A-->>R: on(evento, callback)
  R->>K: envia estado (tempo, pausado)
  K-->>R: estado dos outros (e erros: sala encerrada)
  R->>A: seek, setRate, play, pause para alinhar
  Note over R,A: autoplay bloqueado (NotAllowedError) sobe até a sincronia e vira aviso visível
  U->>P: escreve no chat
  P->>R: sendChat(texto)
  R->>K: mensagem com o apelido
  K-->>R: mensagem de volta, aparece no chat
```

`createPlayerAdapter(video)` está em `lib/player/adapter.ts`; `createRoomSync` vem de `lib/sala/sync.ts`.

## Início (`/`)

- Problema: achar o que ver e quem já está assistindo, como num streaming.
- Requisitos: destaque com fundo do título e ação direta; "Salas abertas agora" (ou um convite para abrir uma, quando não há nenhuma); trilhos horizontais "Adicionados recentemente", um por tipo (Filmes, Séries, Animes, Outros vídeos) e os quatro gêneros com mais títulos, cada um com "Ver tudo" para o Catálogo já filtrado. Trilho com menos de 3 títulos não aparece. No mouse, setas nas bordas passam uma página de cartazes; teclado e controle andam pelos cartões.
- Estados: esqueleto do destaque e de um trilho; vazio com ida à Entrada; erro com tentar de novo.
- Rotas da API: `listTitles` (200 mais novos), `getTitle` (destaque), `listRooms`.

## Catálogo (`/catalogo`)

- Problema: procurar no acervo inteiro.
- Requisitos: grade de cartões em ordem alfabética, com rolagem infinita e prévia em vídeo ao segurar ou passar o mouse (desligada com movimento reduzido); busca e filtros por tipo, gênero e ano, guardados na URL (`?tipo=&genero=&ano=&q=`), os mesmos que o "Ver tudo" dos trilhos usa.
- Estados: esqueleto da grade; vazio ("nada com esses filtros" com limpar filtros); erro com tentar de novo.
- Acessibilidade: cartões são links com nome; filtros em lista própria navegável por setas; foco visível.
- Critérios: filtrar atualiza a URL e a grade; abrir cartão leva ao título; voltar devolve a lista e a rolagem.
- Rotas da API: `listTitles`.

## Título (`/titulo/[id]`)

- Problema: decidir e começar a assistir junto.
- Requisitos: fundo grande com degradê, pôster, nome, ano, tipo, gêneros, duração, sinopse; filme: "Assistir junto" e estado das versões; série e anime: seletor de temporada, episódios com imagem, número, nome, duração e estado (Pronto, Em preparo, Sem versão) e "Assistir junto" por episódio; link "Editar". Elenco não existe no contrato (ver Pendências).
- Estados: esqueleto; 404 "Título não encontrado" com volta ao catálogo; episódio sem versão com botão desabilitado e o porquê.
- Acessibilidade: diálogo modal com foco inicial no nome, Esc cancela, foco volta a quem abriu.
- Critérios: trocar temporada recarrega episódios; criar sala navega para `/sala/{id}`.
- Rotas da API: `getTitle`, `listSeasons`, `listEpisodes`, `getPlayable`, `createRoom`.

## Editor (`/titulo/[id]/editar`)

- Problema: o dono corrige metadados e cuida de versões e faixas.
- Requisitos: dados do título com busca TMDB (`tmdbSearch`, `tmdbDetails`); versões e vagas; áudios e legendas com padrão e rótulos; fontes (informação e remoção, com confirmação); envio do arquivo próprio e troca do original por tus.
- Faixas: `LanguageSelect` (lista curta, o código atual se estiver fora dela e "Outro…" para digitar) em cada áudio e legenda; salva na hora e preenche o rótulo só se vazio. `SubtitleUpload` (botão "Enviar legenda": `.srt`/`.vtt`, idioma, rótulo que acompanha o idioma até ser editado, arquivo de destino só se houver arquivo próprio; UTF-8 e, se falhar, windows-1252). `SubtitleTracks` mostra o chip "Enviada" e o botão Apagar (com `Confirm`) nas legendas enviadas.
- Fontes (`SourcesInfo`): botão "Refazer miniaturas e prévia" por arquivo; desabilitado como "Na fila…" com job ativo e ausente enquanto o arquivo não tem largura e altura (a mesma condição do 409 da API).
- Estados: salvando por campo, erro junto ao controle, confirmação antes de remover.
- Acessibilidade: `Confirm` com foco em Cancelar; botões de ícone com rótulo.
- Critérios: salvar muda o título; remover fonte pede confirmação; padrão de áudio e de legenda são exclusivos.
- Rotas da API: `getTitle`, `updateTitle`, `getPlayable`, `updateAudioTrack`, `updateSubtitleTrack`, `addSubtitle`, `deleteSubtitleTrack`, `refreshThumbnails`, `deleteSource`, `tmdbSearch`, `tmdbDetails`; envio em `UPLOAD_PATH` (tus).

## Entrada (`/entrada`)

- Problema: classificar arquivos novos sem digitar tudo.
- Requisitos: área de soltar e botão "Escolher arquivos" (vários); lista de pendentes com sugestão (tipo, nome, ano, temporada, episódio, TMDB); a sugestão que casa com título existente já vem apontando para ele; seleção e classificação em lote; descartar; lista de envios com progresso, velocidade e pausa.
- Estados: vazio ("nada pendente"), erro de carga, linha ocupada ou com erro (`role="alert"`).
- Acessibilidade: campos agrupados em `fieldset` com legenda; checkbox com nome do arquivo.
- Critérios: nunca mostra caminho de disco; classificar envia `titleId` ou `newTitle`, nunca os dois.
- Rotas da API: `listIncoming`, `classifyIncoming`, `discardIncoming`, `listTitles`; envio tus.

## Fila (`/fila`)

- Problema: ver o que a máquina está processando.
- Requisitos: pistas por recurso (GPU, CPU, E/S) com trabalhos em andamento, na fila, concluídos, falhos e cancelados; progresso, velocidade e tempo restante; cancelar e tentar de novo; atualização ao vivo pelo socket `/jobs`.
- Estados: vazio por pista; erro de carga; reconexão sem perder a lista.
- Critérios: evento do socket atualiza a linha sem recarregar.
- Rotas da API: `listJobs`, `cancelJob`, `retryJob`; socket `/jobs`.

## Atividade (`/atividade`)

- Problema: saber quem mudou o quê.
- Requisitos: linha do tempo com ator, ação, resumo e diferença antes e depois; filtros.
- Estados: vazio; erro; carregar mais.
- Critérios: cada item mostra o diff legível, sem JSON cru.
- Rotas da API: `listActivity`.

## Salas (`/salas`)

- Problema: voltar para uma sessão em andamento.
- Requisitos: lista com pôster, nome, título e episódio, pessoas e "Entrar"; "Criar sala" leva ao catálogo com a dica "Escolha um título e toque em Assistir junto".
- Estados: vazio com a dica; erro; esqueleto.
- Rotas da API: `listRooms`.

## Sala (`/sala/[id]`)

- Problema: assistir em sincronia e conversar.
- Requisitos: player grande; ao lado (embaixo no celular) quem está, com "carregando" de quem está em buffer, e o chat; cabeçalho com nome da sala, título e episódio, compartilhar o link (com ou sem a senha), sair e encerrar sala. Erros da sincronia viram faixa; "A sala foi encerrada" volta para Salas. Na TV o painel lateral recolhe por botão. Autoplay bloqueado aparece de forma visível, com ação para tocar.
- Dono da sala: quem cria a sala recebe uma chave (`ownerKey`) que fica no navegador dele (`localStorage`, `friend-cine:dono:<id>`) e vai no `room:join`; ele aparece como "dono" na lista. Só o dono vê o interruptor "Todos controlam o vídeo" (ligado por padrão; `room:controls`). Desligado, quem não é dono vê "Só o dono controla o vídeo", e o play, a pausa ou o salto dele volta ao ponto da sala com o aviso. Sem o dono na sala, todos controlam e podem encerrar; com ele, só ele encerra.
- Senha (opcional): no "Assistir junto", campo "Senha (opcional)", só números, até 6; vazia, a sala fica aberta. O dono guarda a senha no navegador (`localStorage`, `friend-cine:senha:<id>`) e entra sem digitar. Quem abre uma sala com senha sem tê-la vê "Esta sala tem senha" no lugar do player e digita; a senha vai no `room:join` e fica só na aba (`sessionStorage`). Senha errada, ausente ou em espera (5 erros, 5 minutos) volta ao pedido com a mensagem do servidor, e a senha guardada é esquecida (sem laço de reconexão). O convite pode levar a senha no fragmento `#senha=`, que não chega ao servidor; a tela tira o fragmento da barra, válido ou não. A janela "Compartilhar a sala" mostra o link e a caixa "Enviar com a senha" (marcada a cada abertura), com "Copiar" e, onde o navegador tem, "Compartilhar". Em Salas e na tela inicial, a sala com senha tem um cadeado (e ", com senha" para leitor de tela).
- Estados: carregando sala; sala inexistente; sala encerrada; chat sem mensagens.
- Acessibilidade: chat é `role="log"` com campo rotulado; `Esc` fecha menus.
- Critérios: vídeo toca e `currentTime` avança; mensagem enviada aparece no chat.
- Rotas da API: `getRoom`, `getPlayable`, `closeRoom`; socket `/rooms`.

## Apelido

- Problema: a sala precisa de um nome para cada pessoa, sem conta.
- Requisitos: diálogo modal na primeira visita (1 a 32 caracteres, `ActorSchema`); "Trocar" reabre com Cancelar; guardado em `localStorage` (`friend-cine:nickname`), na memória se o armazenamento falhar.
- Critérios: sem apelido não há `Assistir junto`; valor inválido guardado vale como ausente.
- Rotas da API: nenhuma.

## Player

- Problema: tocar HLS com controles bons em mouse, toque e controle remoto.
- Requisitos: hls.js com ABR (`abr.ts`); controles próprios (reproduzir, posição com miniaturas, volume, tela cheia, áudio, legenda, qualidade); `data-nav-trap` com `nav:leave` nas bordas; Cast (`cast.ts`); modo controle remoto em `hover: none` ou `data-tv`.
- Legenda inicial: o player deixou de ligar sozinho a legenda forçada; liga só a `default` do master (o servidor aplica o Padrão e a regra de reserva, ver [mídia](../midia.md)).
- Acessibilidade: `aria-label` em todo botão de ícone e na posição e volume; menus com `data-nav-layer`.
- Rotas da API: nenhuma própria; recebe `masterUrl`, `thumbsUrl` e legendas do playable.

## Modo simulado

Permite desenvolver e demonstrar a interface sem a API.

| Item | Como |
|---|---|
| Gerar a mídia | `npm -w @friend-cine/web run mock:media` (precisa de `ffmpeg` no PATH); grava em `apps/web/mock-media/`, fora do git |
| Subir | `npm -w @friend-cine/web run dev:mock` |
| Fixtures | `apps/web/src/mocks/fixtures.ts` (cada item passa pelo schema do shared; nomes levam "(SIMULADO)") |
| Handlers | `apps/web/src/mocks/handlers.ts` (MSW), `jobs-socket.ts` (socket falso da fila), `browser.ts` |
| Servidor da mídia | `apps/web/vite.mock.ts`, plugin ativo só no modo `mock` |
| Fumaça | `python apps/web/scripts/fumaca.py` |

Sem API, o `socket.io` da sala recebe 404; a sincronia local não depende dele.

Na integração com a API real: trocar `src/lib/sala/sync.ts` para re-exportar `../sync` quando a biblioteca da Sala chegar. Apagar `src/mocks` e `vite.mock.ts` não é necessário: não vão ao build (há teste e a conferência `grep -rli "msw\|mockServiceWorker\|SIMULADO" apps/web/build` deve achar 0 arquivos).

## Pendências

- Sem aparelho real: Cast, Safari e iOS, e TV (controle remoto de verdade) não foram testados.
- ABR não foi exercitado com rede lenta real.
- Envio tus concluído de ponta a ponta não foi testado (o simulado não implementa o servidor tus).
- Elenco ausente na página do título, por falta no contrato.
- Pedidos de mudança no shared: seção "Pedidos ao shared" do [plano](../planos/2026-12-05-web-telas.md#pedidos-ao-shared).
