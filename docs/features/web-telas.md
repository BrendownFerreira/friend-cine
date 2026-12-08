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
  C -->|"Coleções"| K["Coleções /colecoes"]
  K -->|"coleção"| P["Coleção /colecao/id"]
  T -->|"trilha"| P
  P -->|"título"| T
  G["Classificação /classificacao"] -.->|"nomes que o editor usa"| E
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
- Requisitos: destaque com fundo do título e ação direta; "Salas abertas agora" (ou um convite para abrir uma, quando não há nenhuma); trilhos horizontais: "Adicionados recentemente" (seguido do trilho "Coleções", com "Ver tudo" em `/colecoes`, quando há coleções), um por categoria com título (na ordem das categorias, com o nome que o dono deu), um por formato (Filmes, Séries, Outros vídeos) e os quatro gêneros com mais títulos, cada um com "Ver tudo" para o Catálogo já filtrado. Trilho de formato ou de gênero com menos de 3 títulos não aparece. No mouse, setas nas bordas passam uma página de cartazes; teclado e controle andam pelos cartões.
- Estados: esqueleto do destaque e de um trilho; vazio com ida à Entrada; erro com tentar de novo.
- Rotas da API: `listTitles` (200 mais novos), `getTitle` (destaque), `listRooms`, `listCategories`, `listCollections`.

## Catálogo (`/catalogo`)

- Problema: procurar no acervo inteiro.
- Requisitos: grade de cartões em ordem alfabética, com rolagem infinita e prévia em vídeo ao segurar ou passar o mouse (desligada com movimento reduzido); busca e filtros por formato (Tudo, Filmes, Séries, Outros), categoria, gênero, etiqueta (a tag) e ano, guardados na URL (`?tipo=&categoria=&genero=&tag=&ano=&q=`), os mesmos que o "Ver tudo" dos trilhos e os links do título usam. `categoria` é o slug; `genero` e `tag` são ids. Trocar a categoria solta o gênero preso a outra. Gênero e etiqueta só oferecem os que têm título (o escolhido fica mesmo vazio); o gênero mostra o caminho pelos pais ("Fantasia › Isekai") e filtra também os filhos.
- Estados: esqueleto da grade; vazio ("nada com esses filtros" com limpar filtros); erro com tentar de novo.
- Acessibilidade: cartões são links com nome; filtros em lista própria navegável por setas; foco visível.
- Critérios: filtrar atualiza a URL e a grade; abrir cartão leva ao título; voltar devolve a lista e a rolagem.
- Rotas da API: `listTitles`, `listCategories`, `listGenres`, `listTags`.

## Título (`/titulo/[id]`)

- Problema: decidir e começar a assistir junto.
- Requisitos: fundo grande com degradê, pôster, nome, ano, formato, duração, sinopse; trilha de coleções ("Marvel › Homem-Aranha", um caminho por coleção direta, cada nível um link para `/colecao/id`); categorias, gêneros e etiquetas como links para o Catálogo já filtrado; filme ou outro vídeo: "Assistir junto" e estado das versões; série: seletor de temporada e episódios em cards numa grade (duas colunas no celular; da tablet em diante, quantos cards de ~250px couberem), cada card inteiro um botão de "Assistir junto" com miniatura (imagem do TMDB; sem ela, o quadro tirado do vídeo; sem nenhuma, o número), número, nome, duração e estado (Em preparo, Falhou, Sem versão; o Pronto fica implícito no botão de tocar que aparece no hover e no foco); parar o mouse (ou segurar o dedo) no card toca a prévia sem som, e soltar depois de segurar não abre a sala; link "Editar". Episódio que o TMDB conhece e o acervo ainda não tem (sem arquivo, `playableId` nulo) mantém imagem do TMDB, nome e número, e no lugar do estado mostra "Estreia em 12 de janeiro de 2027" (data futura, com o ano e comparada com a data local de hoje) ou "Ainda não está no acervo" (data de hoje, passada ou ausente); o botão fica desligado, ligado a esse texto por `aria-describedby`, sem prévia e sem o "Nenhuma versão pronta" embaixo, e nunca abre sala (a regra é a `watchState` com `originalState` nulo). A página abre a primeira temporada (menor número) com algum episódio com arquivo, que `listSeasons` informa em `episodesWithFile`; se nenhuma tem, a primeira (a escolha feita depois no seletor é mantida). A ação principal "Assistir junto" da série só vale com um episódio pronto na temporada aberta; desligada, o motivo segue o estado real dos episódios dela: algum em preparo, "Versões em preparo"; com arquivo mas nenhum pronto, "Nenhuma versão pronta"; nenhum com arquivo, "Nenhum episódio desta temporada tem arquivo ainda". Abaixo, um trilho por coleção direta ("Ver tudo" leva à coleção) e o trilho "Parecidos" (`getSimilar`; sem parecidos, não aparece). Elenco não existe no contrato (ver Pendências).
- Estados: esqueleto; 404 "Título não encontrado" com volta ao catálogo; episódio sem versão com o card desabilitado e o porquê embaixo, ligado por `aria-describedby`.
- Acessibilidade: diálogo modal com foco inicial no nome, Esc cancela, foco volta a quem abriu.
- Critérios: trocar temporada recarrega episódios; criar sala navega para `/sala/{id}`.
- Rotas da API: `getTitle`, `getSimilar`, `getCollection`, `listSeasons`, `listEpisodes`, `getPlayable`, `createRoom`.

## Editor (`/titulo/[id]/editar`)

- Problema: o dono corrige metadados e cuida de versões e faixas.
- Requisitos: dados do título com busca TMDB (`tmdbSearch`, `tmdbDetails`); versões e vagas; áudios e legendas com padrão e rótulos; fontes (informação e remoção, com confirmação); envio do arquivo próprio e troca do original por tus.
- Classificação do título (`MetadataForm`): Formato em pílulas (Filme, Série, Outro; só `series` tem temporadas, Anime é categoria); Categorias (só as que existem, sem criar), Gêneros (sugere os que cabem nas categorias marcadas, com o caminho pelos pais; nome novo cria o gênero em pt-BR), Tags (palavras soltas; sugere as que têm título e as ligadas às palavras-chave do TMDB do título) e Coleções (cada uma com o papel do título nela: principal, prequel, sequência, spin-off, especial, crossover, relacionado; a coleção do TMDB aparece como sugestão). Ao escolher um resultado do TMDB, categorias e gêneros vêm da tradução do servidor (`suggested`), a coleção do TMDB entra, e as palavras-chave aparecem num grupo "Do TMDB" para adicionar uma a uma ou todas.
- Faixas: `LanguageSelect` (lista curta, o código atual se estiver fora dela e "Outro…" para digitar) em cada áudio e legenda; salva na hora e preenche o rótulo só se vazio. `SubtitleUpload` (botão "Enviar legenda": `.srt`/`.vtt`, idioma, rótulo que acompanha o idioma até ser editado, arquivo de destino só se houver arquivo próprio; UTF-8 e, se falhar, windows-1252). `SubtitleTracks` mostra o chip "Enviada" e o botão Apagar (com `Confirm`) nas legendas enviadas.
- Fontes (`SourcesInfo`): botão "Refazer miniaturas e prévia" por arquivo; desabilitado como "Na fila…" com job ativo e ausente enquanto o arquivo não tem largura e altura (a mesma condição do 409 da API).
- Temporadas e episódios do TMDB (`TmdbEpisodesSync`): só aparece em série com `tmdbKind` `tv` e `tmdbId` (filme, série sem TMDB e "outro" não têm a seção), mesmo sem temporada nenhuma, que é o caso principal. Diz "Troca nomes, sinopses e imagens dos episódios pelos do TMDB, inclusive o que foi escrito à mão. O que o TMDB não tem fica como está." e tem o botão "Atualizar pelo TMDB" (`syncTitleTmdb`). Enquanto o pedido roda o botão fica com `aria-busy="true"` e "Atualizando…", sem `disabled` (controle desabilitado perde o foco) e com uma guarda contra o segundo clique; no fim a tela relê as temporadas e os episódios, mantendo a temporada e o episódio escolhidos e a edição não salva do formulário (se a temporada escolhida sumiu, vai para a de abertura, a primeira com arquivo), e só então mostra o resultado, em `role="status"`: "2 episódios atualizados, 3 novos" (singular: "1 episódio atualizado, 1 novo"); "atualizados" são só os que mudaram. Erro (409 "Este título não tem série do TMDB", 503 e outros) aparece em `role="alert"` com a mensagem da API. O pedido pode demorar (uma ou duas leituras ao TMDB por temporada) e o cliente não tem tempo limite.
- Estados: salvando por campo, erro junto ao controle, confirmação antes de remover.
- Acessibilidade: `Confirm` com foco em Cancelar; botões de ícone com rótulo.
- Critérios: salvar muda o título; remover fonte pede confirmação; padrão de áudio e de legenda são exclusivos.
- Rotas da API: `getTitle`, `updateTitle`, `listCategories`, `listGenres`, `listTags`, `listCollections`, `getPlayable`, `updateAudioTrack`, `updateSubtitleTrack`, `addSubtitle`, `deleteSubtitleTrack`, `refreshThumbnails`, `deleteSource`, `tmdbSearch`, `tmdbDetails`, `syncTitleTmdb`, `listSeasons`, `listEpisodes`; envio em `UPLOAD_PATH` (tus).

## Entrada (`/entrada`)

- Problema: classificar arquivos novos sem digitar tudo.
- Requisitos: área de soltar e botão "Escolher arquivos" (vários); lista de pendentes com sugestão (formato, nome, ano, temporada, episódio, TMDB); a sugestão que casa com título existente já vem apontando para ele, primeiro pelo TMDB (`existing` da listagem; a tela busca o título com `getTitle`, uma vez por título distinto, para mostrar categorias e gêneros) e depois pelo nome; a linha em "Título existente" que manteve o título, a temporada e o episódio sugeridos, quando esse episódio já tem arquivo, mostra desde o carregamento "Esse episódio já tem arquivo; troque a original pelo editor." (`role="status"`, texto com "Atenção:", não só cor), e confirmar a recusa com a mesma mensagem (`existing` e o aviso são lidos na carga da lista e não se atualizam depois de classificar outro arquivo do mesmo episódio; o 409 do confirmar cobre esse caso); seleção e classificação em lote; descartar; lista de envios com progresso, velocidade e pausa.
- Estados: vazio ("nada pendente"), erro de carga, linha ocupada ou com erro (`role="alert"`).
- Acessibilidade: campos agrupados em `fieldset` com legenda; checkbox com nome do arquivo.
- Critérios: nunca mostra caminho de disco; classificar envia `titleId` ou `newTitle`, nunca os dois.
- Rotas da API: `listIncoming`, `classifyIncoming`, `discardIncoming`, `listTitles`, `getTitle`; envio tus.

## Coleções (`/colecoes`)

- Problema: ver e criar as coleções do acervo.
- Requisitos: só as coleções de topo (`listCollections` com `root=1`), agrupadas por tipo (Universos, Franquias, Sagas, Coleções temáticas, Estúdios), cada uma um cartão com a imagem e a contagem; "Nova coleção" (nome em pt-BR e o tipo em pílulas) e "Buscar coleções no TMDB" (`fillCollectionsFromTmdb`, mostra quantos títulos entraram).
- Estados: esqueleto; vazio; erro com tentar de novo.
- Rotas da API: `listCollections`, `createCollection`, `fillCollectionsFromTmdb`.

## Coleção (`/colecao/[id]`)

- Problema: assistir uma coleção na ordem certa e organizá-la.
- Requisitos: o visual segue o tipo. Universo e estúdio mostram um trilho por coleção filha (e "Outros títulos" ou "Títulos" para os itens soltos); franquia e saga mostram os títulos numa lista numerada, com o papel de cada um e a troca "Ordem da história" / "Ordem de lançamento"; tema mostra uma grade. Trilha "Onde esta coleção está" com os pais. Edição na própria página: nome (pt-BR) e tipo, itens (buscar título ou coleção para pôr, tirar, reordenar e escolher o papel), imagem (de um título da coleção) e apagar (as filhas ficam).
- Estados: esqueleto; coleção inexistente; vazia; erro. Pôr uma coleção dentro dela mesma ou de uma neta mostra o 409 da API.
- Rotas da API: `getCollection`, `updateCollection`, `deleteCollection`, `listTitles` (`collection`), `listCollections`.

## Classificação (`/classificacao`)

- Problema: o dono cuida dos nomes que os títulos usam para se organizar.
- Requisitos: três abas (Categorias, Gêneros, Tags) com setas, Home e End. Categorias: criar, renomear, subir, descer e apagar. Gêneros: árvore com filhos e categoria; criar (também "Novo filho"), editar (nomes, pai e categoria) e apagar (os filhos sobem para a raiz). Tags: lista filtrável com a contagem de títulos, renomear e apagar (a tag sem título continua até o dono apagá-la). Todo nome tem pt-BR e en (`names`); a tela mostra o pt-BR e, sem ele, o en.
- Estados: esqueleto; vazio; erro com tentar de novo; `Confirm` antes de apagar, dizendo em quantos títulos ela está.
- Rotas da API: `listCategories`, `createCategory`, `updateCategory`, `deleteCategory`, `listGenres`, `createGenre`, `updateGenre`, `deleteGenre`, `listTags`, `updateTag`, `deleteTag`.

## Fila (`/fila`)

- Problema: ver o que a máquina está processando.
- Requisitos: pistas por recurso (GPU, CPU, E/S) com trabalhos em andamento, na fila, concluídos, falhos e cancelados; progresso, velocidade e tempo restante; cancelar e tentar de novo; atualização ao vivo pelo socket `/jobs`.
- Estados: vazio por pista; erro de carga; reconexão sem perder a lista.
- Critérios: evento do socket atualiza a linha sem recarregar.
- Métricas (embaixo, `lib/fila/ServerMetrics.svelte`): cards do servidor (processador com % e núcleos, memória, disco da pasta de dados, carga média, ligado há) e da API (ligada há, memória do processo com rss e heap, tarefas em andamento e esperando, banco e codificador, versão e Node). Consulta `metrics` a cada 5 s, só com a aba visível (ao voltar, lê na hora), e mostra "Atualizado às" com a hora da leitura. A barra fica verde até 75%, amarela até 90% e vermelha acima.
- Faixa de disco baixo (acima do quadro, `lib/fila/DiskStrip.svelte`, texto de `stripText` em `lib/fila/disk.ts`): quando o livre do servidor fica abaixo da reserva, mostra "Conversões paradas: pouco espaço no disco (6 GB livres, reserva de 10 GB)." num aviso em cor de aviso, `role="status"`, sem tirar o foco nem bloquear nada. Lê `getDisk` ao abrir, a cada 30 s (só com a aba visível) e quando a lista de jobs muda de tarefa ou de estado; sumiu o aviso quando o disco está bom ou a leitura falha. No modo simulado, `/fila?disco=baixo` mostra a faixa.
- Estados das métricas: esqueleto; erro sem dados ("Tentando de novo a cada 5 segundos"); erro com dados mantém os últimos e troca o carimbo por "Sem resposta. Dados das …"; disco ou carga média ausentes mostram "—" com o porquê.
- Rotas da API: `listJobs`, `cancelJob`, `retryJob`, `metrics`, `getDisk`; socket `/jobs`.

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
- Senha (opcional): no "Assistir junto", campo "Senha (opcional)", 6 números; vazia, a sala fica aberta. O dono guarda a senha no navegador (`localStorage`, `friend-cine:senha:<id>`) e entra sem digitar. Quem abre uma sala com senha sem tê-la vê "Esta sala tem senha" no lugar do player e digita; a senha vai no `room:join` e fica só na aba (`sessionStorage`). Senha errada, ausente ou em espera (5 erros, 5 minutos) volta ao pedido com a mensagem do servidor, e a senha guardada é esquecida (sem laço de reconexão). O convite pode levar a senha no fragmento `#senha=`, que não chega ao servidor; a tela tira o fragmento da barra, válido ou não. A janela "Compartilhar a sala" mostra o link e a caixa "Enviar com a senha" (marcada a cada abertura), com "Copiar" e, onde o navegador tem, "Compartilhar". Em Salas e na tela inicial, a sala com senha tem um cadeado (e ", com senha" para leitor de tela).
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

## Torrent na Entrada

- Problema: trazer um filme de um link magnético ou de um `.torrent` sem baixar no computador e subir de novo.
- Onde: página `/entrada`. O botão "Colar link magnético" fica ao lado de "Escolher arquivos" na área de soltar; um `.torrent` solto ou escolhido ali vira `addTorrentFile` (lido em base64, recusado acima de 10 MB antes de enviar).
- Telas: `lib/torrent/` (`MagnetField`, `TorrentList`, `TorrentCard`, `FileTree`); funções puras em `torrent-view.ts`; lista ao vivo em `torrents-store.ts` (eventos `torrents:progress` e `torrents:changed` do socket de `/jobs`).
- Card por torrent, conforme o estado: `metadata` busca o conteúdo (aviso de "ninguém compartilhando" depois de 20 s sem pares); `choosing` mostra a árvore de arquivos com o total escolhido e o espaço livre, e "Baixar" fica sem efeito, com o motivo escrito, quando nada está marcado ou o disco não comporta; `queued`, `downloading` e `paused` mostram a barra de progresso, velocidade, tempo restante e pares, com Pausar, Retomar e Cancelar (cancelar pede confirmação, porque apaga o que já veio); `delivering` (transitório) mostra só a frase do estado; `done` e `canceled` mostram a frase e "Dispensar"; `failed` mostra o erro e só "Dispensar", com a frase "Dispensar apaga o que já foi baixado." (o dispensar apaga a pasta e o `.torrent` de um torrent com erro).
- Erros: o do servidor, inclusive o 507 de falta de espaço, aparece na linha do próprio card; o do magnet, na linha do campo.
- Torrent indisponível (`available` falso): o botão do magnet fica desabilitado, o `.torrent` é recusado e a tela diz "O torrent não está disponível neste servidor".
- Ao concluir um torrent, a lista "Esperando classificação" recarrega e mostra os vídeos entregues.
- Acessibilidade: pastas são `<details>`, cada arquivo é uma caixa de seleção rotulada, o botão sem efeito usa `aria-disabled` e `aria-describedby` (continua focável e o motivo é lido), a barra tem `aria-label`, o foco volta ao botão do magnet ao fechar o campo.

### Torrent no modo simulado

| URL | O que mostra |
|---|---|
| `/entrada` | cola um magnet (`magnet:?xt=urn:btih:` mais 40 hexadecimais, `&dn=` dá o nome): vira `choosing` em 3 s com 6 arquivos; baixar leva cerca de 10 s e entrega o vídeo à Entrada |
| `/entrada?disco=baixo` | "Baixar" responde 507 com a mensagem de espaço |
| `/entrada?torrent=semfontes` | o magnet fica em `metadata` com 0 pares |
| `/entrada?torrent=indisponivel` | `available` falso |

Estado e relógio do simulado: `src/mocks/torrents.ts` (`tickTorrents`, chamado a cada 1 s por `jobs-socket.ts`).

## Legendas do torrent

- Classificação (`IncomingRow`): a linha de um vídeo vindo de torrent que traz legendas mostra "Legendas do torrent", com uma caixa por legenda (nome, idioma, tamanho e, se já foi ligada, "Já usada em T1:E1"). Começam marcadas as do par que ainda não foram usadas (`defaultSubtitleIds`); a pessoa marca e desmarca à vontade. `toClassify` manda `subtitleFileIds` só em linha de torrent, com exatamente os ids marcados (`[]` quando nenhum); arquivo enviado não manda o campo. Com mais de três legendas, a seção começa recolhida em tela estreita (`<details>`).
- Legendas soltas (`LooseSubtitles`, na coluna de envio da Entrada): lista nome, idioma, tamanho e torrent de origem, com "Apagar" (confirmação). A seção só existe quando há soltas; ao apagar, o foco vai para a vizinha ou, sem nenhuma, ao título "Esperando classificação".
- Editor (`LooseSubtitlePicker`, abaixo de "Enviar legenda"): "Usar uma legenda solta" só aparece quando há soltas. Escolhe a legenda, edita idioma e rótulo, "Usar" liga e a faixa nova entra na lista; a solta continua disponível para outros vídeos.
- Se a lista de soltas não carrega, a seção mostra o erro com "Tentar de novo". A lista só é lida ao abrir a página (não recarrega sozinha quando um torrent conclui nem junto com a lista de torrents); soltas novas aparecem ao recarregar.
- O `<details>` das legendas da linha é decidido só ao montar a linha (aberto, ou recolhido com mais de três legendas em tela estreita); girar o aparelho depois não o reabre nem o recolhe.
- Ao ligar uma solta no editor não há anúncio por leitor de tela: só o foco volta ao botão e a faixa nova entra na lista.
- Lógica pura: `lib/entrada/subtitle-choice.ts`.

| URL | O que mostra |
|---|---|
| `/entrada` | a linha "Noites.de.Cobre.S01E05" traz três legendas (a do par marcada, uma em inglês e uma "Já usada em T1:E1"); a seção "Legendas soltas" lista duas, uma sem torrent de origem |
| `/titulo/<id>/editar` | na parte de legendas, "Usar uma legenda solta" liga a escolhida ao vídeo |
