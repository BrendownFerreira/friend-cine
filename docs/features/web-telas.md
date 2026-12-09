# Interface web: telas e player

Plano de origem: [docs/planos/2026-12-05-web-telas.md](../planos/2026-12-05-web-telas.md). Sistema visual: [web-sistema-visual](../design/2026-12-05-web-sistema-visual.md). Contratos: `packages/shared/src` (rotas em `api/routes*`).

Regras comuns: tudo por `apiCall`; imagens e mídia só pelas URLs que a API devolve; sockets por `connectSocket` (`jobsSocket` em `/jobs`); texto em pt-BR; tudo por teclado e setas; alvos de 44px ou mais; contraste AA; de 360px a 3840px. Estados de toda tela: carregando, vazio, erro (ver sistema visual). Sem apelido, o diálogo de apelido bloqueia a entrada no site (o `/login` e o `/admin` não pedem apelido). Tela de gestão mora no `/admin`; as telas de uso mostram um atalho de gestão só a quem tem a permissão dele, e quem não tem sessão não vê nenhum.

## Fluxo principal

```mermaid
flowchart LR
  C["Início / e Catálogo /catalogo"] -->|"cartão"| T["Título /titulo/id"]
  T -->|"Assistir"| A["Assistir /assistir/id"]
  T -->|"Assistir junto"| D{"Diálogo: nome da sala"}
  D -->|"Criar sala (createRoom)"| S["Sala /sala/id"]
  A -->|"Abrir como sala"| S
  S -->|"Sair ou sala encerrada"| L["Salas /salas"]
  L -->|"Entrar"| S
  T -->|"Editar (só com permissão)"| E["Editor /admin/titulos/id"]
  M["Títulos /admin/titulos"] -->|"linha"| E
  I["Entrada /admin/entrada"] -->|"classificar"| T
  C -->|"Coleções"| K["Coleções /colecoes"]
  K -->|"coleção"| P["Coleção /colecao/id"]
  T -->|"trilha"| P
  P -->|"título"| T
  G["Classificação /admin/classificacao"] -.->|"nomes que o editor usa"| E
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
- Requisitos: destaque com fundo do título e ação direta: o botão diz "Assistir" e leva a `/titulo/id`, onde está o botão principal (sem versão pronta, fica desligado com o motivo embaixo); com `logoUrl`, o `h2` do destaque mostra o logo no lugar do nome, com o nome como `alt` (até 100px de altura no celular e até 520 x 170px no desktop; falhou, volta ao texto; `TitleName`, o mesmo da página do título); "Salas abertas agora" (ou um convite para abrir uma, quando não há nenhuma); trilhos horizontais: "Adicionados recentemente" (seguido do trilho "Coleções", com "Ver tudo" em `/colecoes`, quando há coleções), um por categoria com título (na ordem das categorias, com o nome que o dono deu), um por formato (Filmes, Séries, Outros vídeos) e os quatro gêneros com mais títulos, cada um com "Ver tudo" para o Catálogo já filtrado. Trilho de formato ou de gênero com menos de 3 títulos não aparece. No mouse, setas nas bordas passam uma página de cartazes; teclado e controle andam pelos cartões.
- Estados: esqueleto do destaque e de um trilho; vazio, com ida à Entrada só para quem pode abri-la; erro com tentar de novo. "Salas abertas agora" tem estados próprios: esqueleto da fileira enquanto `listRooms` responde, "Não foi possível carregar as salas." com "Tentar de novo" quando falha, e o convite só quando a lista chega vazia.
- Rotas da API: `listTitles` (200 mais novos), `getTitle` (destaque), `listRooms`, `listCategories`, `listCollections`.

## Catálogo (`/catalogo`)

- Problema: procurar no acervo inteiro.
- Requisitos: grade de cartões em ordem alfabética, com rolagem infinita e prévia em vídeo ao segurar ou passar o mouse (desligada com movimento reduzido); busca e filtros por formato (Tudo, Filmes, Séries, Outros), categoria, gênero, etiqueta (a tag) e ano, guardados na URL (`?tipo=&categoria=&genero=&tag=&pessoa=&ano=&q=`), os mesmos que o "Ver tudo" dos trilhos e os links do título usam. `categoria` é o slug; `genero`, `tag` e `pessoa` são ids. Trocar a categoria solta o gênero preso a outra. Gênero e etiqueta só oferecem os que têm título (o escolhido fica mesmo vazio); o gênero mostra o caminho pelos pais ("Fantasia › Isekai") e filtra também os filhos. Abaixo de 720 px, abas e busca ficam na página e as quatro listas vão para o botão "Filtros" (com a contagem dos ativos), que abre um painel por baixo (`<dialog>` modal: foco preso, Esc, toque no fundo e "Fechar" fecham e devolvem o foco ao botão; cada escolha já vale na URL; "Limpar" tira as quatro e "Ver N títulos" fecha). No desktop as listas ficam na página.
- Filtro por pessoa (`?pessoa=<id>`, o id nosso, vindo da ficha e do elenco do título): a lista chama `listTitles` com `person` (elenco, direção ou criação) e soma com os outros filtros. O topo troca "Catálogo" por "Títulos com Helena Prado" (nome e foto pequena, 48px, de `getPerson`; sem foto, as iniciais), menor no celular para caber em duas linhas, e mostra o botão "Tirar filtro" (nome "Tirar filtro de pessoa"), que tira só a pessoa e põe o foco no título da página. Enquanto `getPerson` não responde, ou se falha por outro motivo, o topo fica "Catálogo" e a lista filtrada segue. Pessoa que não existe (404): vazio "Pessoa não encontrada" com "Tirar filtro de pessoa", no lugar da grade. "Limpar filtros" tira a pessoa também.
- Estados: esqueleto da grade; vazio ("nada com esses filtros" com limpar filtros); erro com tentar de novo.
- Acessibilidade: cartões são links com nome; filtros em lista própria navegável por setas; foco visível.
- Badges do cartão (`PosterCard`, em todo lugar que usa o cartão de título: início, catálogo, coleções, trilhos da página do título; o card de episódio não tem): classificação indicativa no canto de baixo à esquerda e qualidade (`4K`, `1080p`, `720p`...) no canto de baixo à direita, a 6px da borda, para não cobrir rosto. Classificação com a cor da faixa (`RatingBadge`, 22px); qualidade com fundo escuro translúcido e texto claro (`TextBadge` `overlay`), que lê sobre qualquer pôster. Os dois somem com transição de opacidade de 0,2s quando a prévia começa a tocar (`preview.playing`) e voltam quando ela para; com movimento reduzido a troca é sem transição (e a prévia nem arma). Cartaz com menos de 84px de largura (consulta de contêiner) mostra só a classificação; na grade de três colunas do celular os dois cabem. Para o leitor de tela os badges são decorativos e o nome do link ganha um trecho curto escondido: "Nave Mãe, classificação 14 aproximada, 4K". Os dados vêm da própria `listTitles` (`ageRating`, `ageRatingSource`, `quality`), sem pedido por cartão.
- Critérios: filtrar atualiza a URL e a grade; abrir cartão leva ao título; voltar devolve a lista e a rolagem.
- Rotas da API: `listTitles`, `listCategories`, `listGenres`, `listTags`.

## Título (`/titulo/[id]`)

- Problema: decidir e começar a assistir, sozinho ou junto.
- Requisitos: fundo grande com degradê, pôster, nome, ano, formato, duração, sinopse; trilha de coleções ("Marvel › Homem-Aranha", um caminho por coleção direta, cada nível um link para `/colecao/id`); categorias, gêneros e etiquetas como links para o Catálogo já filtrado; botão principal e, ao lado, "Assistir junto" (ver abaixo); ordem do topo (a mesma no celular e no desktop): nome e selos, ações, frase de efeito e sinopse, ficha, coleções e por fim categorias, gêneros e etiquetas. No celular nome e selos ocupam a largura toda: com fundo, o pôster sai e o fundo aparece numa faixa acima do nome; sem fundo, o pôster pequeno (96px) fica acima. O botão principal ocupa a linha toda e as outras ações vão na linha de baixo; no desktop, pôster à esquerda e as ações numa linha só. Os links de coleção, categoria, gênero e etiqueta têm 32px de desenho e 44px de área de toque (um `::after` 6px para cima e para baixo; 12px entre as linhas, para as áreas não se sobreporem); filme ou outro vídeo: estado das versões; série: seletor de temporada e episódios numa lista no celular (miniatura à esquerda, número, nome, duração e estado ao lado, resumo em até duas linhas embaixo) e, da tablet em diante (560px), em cards numa grade de quantos cards de ~250px couberem, cada card inteiro um link para `/assistir/<vídeo>` (nome acessível "Assistir: episódio 3, Nome") com miniatura (imagem do TMDB; sem ela, o quadro tirado do vídeo; sem nenhuma, o número), número, nome, duração e estado (Em preparo, Falhou, Sem versão; o Pronto fica implícito no botão de tocar que aparece no hover e no foco); parar o mouse (ou segurar o dedo) no card toca a prévia sem som, e soltar depois de segurar não abre o vídeo; "Editar" é a última ação da linha, botão fantasma (sem fundo, texto apagado) que leva ao editor em `/admin/titulos/<id>`, e só aparece para quem tem `catalog.write` ou `media.manage`. Episódio que o TMDB conhece e o acervo ainda não tem (sem arquivo, `playableId` nulo) mantém imagem do TMDB, nome e número, e no lugar do estado mostra "Estreia em 12 de janeiro de 2027" (data futura, com o ano e comparada com a data local de hoje) ou "Ainda não está no acervo" (data de hoje, passada ou ausente); o card fica sem link (`role="group"` com `aria-disabled`, fora da ordem de tabulação), ligado a esse texto por `aria-describedby`, sem prévia e sem o "Nenhuma versão pronta" embaixo, e nunca abre sala (a regra é a `watchState` com `originalState` nulo). A página abre a primeira temporada (menor número) com algum episódio com arquivo, que `listSeasons` informa em `episodesWithFile`; se nenhuma tem, a primeira (a escolha feita depois no seletor é mantida). O botão principal da série só vale com um episódio pronto na temporada aberta; desligado, o motivo segue o estado real dos episódios dela: algum em preparo, "Versões em preparo"; com arquivo mas nenhum pronto, "Nenhuma versão pronta"; nenhum com arquivo, "Nenhum episódio desta temporada tem arquivo ainda". Abaixo, um trilho por coleção direta ("Ver tudo" leva à coleção) e o trilho "Parecidos" (`getSimilar`; sem parecidos, não aparece). Entre os episódios (ou o fim do topo, no filme) e esses trilhos, a faixa "Elenco".
- Badges e ficha (`TitleBadges`, `TitleFacts`): a linha de metadados fica ano, duração, badge de formato e, logo depois dele, classificação (`RatingBadge` de 26px), qualidade e áudio (`Dublado`, `Legendado`, `5.1`, cada um só se verdadeiro, com o traço do badge de formato). A classificação tem nome para leitor de tela ("Classificação 14", "Classificação Livre"); a convertida dos EUA tem a mesma cor, com a dica "Aproximada, pela classificação dos EUA" no `title` e no nome ("Classificação 14, aproximada, pela classificação dos EUA"). A frase de efeito abre o bloco do texto, a sinopse vem em seguida e uma ficha compacta (`<dl>` em linha, rótulo pequeno e apagado sobre o valor) fecha: nota do público ("7,4" e "1.832 votos"; sem votos não aparece), estreia por extenso ("22 de agosto de 2019", formatada em UTC para não voltar um dia em fuso negativo), situação traduzida (Lançado, Encerrada, Em exibição, Cancelada, Em produção, Em pós-produção, Planejado, Anunciado, Piloto; a desconhecida aparece crua), país ou países de origem em pt-BR (`Intl.DisplayNames`) e a origem da classificação ("Classificação do Brasil", "Aproximada, pela classificação dos EUA", "Escolhida à mão"). A ficha também traz, primeiro, "Direção" (filme) ou "Criação" (série) com os nomes unidos em português ("Ana", "Ana e Beto", "Ana, Beto e Caio"), cada nome um link sublinhado de leve para o catálogo filtrado pela pessoa (área de toque aumentada para cima e para baixo sem mexer na linha), e, depois dos países, "Produção" (produtoras) e "Exibição original" (canal ou serviço da série), em texto. Campo vazio não aparece; sem nenhum, a ficha não existe.
- Elenco (`CastRail`): faixa horizontal rolável no jeito dos trilhos (`TitleRail`: encaixe por item, setas nas bordas só com mouse, teclado e controle andam pelas pessoas), com até 20 pessoas na ordem do TMDB. Cada uma é um link para `/catalogo?pessoa=<id>` com foto redonda de 88px (`PersonPhoto`, `loading="lazy"`, tamanho fixo; sem foto ou com a foto quebrada, as iniciais da primeira e da última palavra num círculo `--raised` com texto `--muted`), o nome e o personagem embaixo (duas linhas no máximo cada; o leitor ouve "Helena Prado como Dona Lúcia"). Item de 112px no celular (três e um pedaço à vista) e 128px a partir de 720px, 148px de altura, acima do alvo de 44px. Foco: o anel duplo (`--focus-ring`) vai na foto e o nome ganha sublinhado, porque o contorno do link seria cortado pela rolagem. Sem elenco (documentário, título sem TMDB), a faixa não aparece.
- Botão principal (`lib/assistir/main-action.ts`): link para `/assistir/<vídeo>` que lê o progresso gravado neste navegador (`friend-cine:progresso:<título>`, um registro por título) e escolhe o rótulo. Filme: "Assistir" (sem registro), "Continuar (12:34)" (registro desse vídeo, não visto) e "Assistir de novo" (visto). Série: "Assistir, T1:E1" (o primeiro episódio com versão pronta da temporada aberta) e "Continuar, T1:E3" (o episódio do registro, que não foi visto; o número vem de `getPlayable` e, se essa leitura falha, o botão cai para o primeiro episódio). Registro de vídeo que não é mais do título, ou de um episódio que deixou de estar pronto (em preparo ou sem versão pronta), é ignorado, sem apagar (`usableProgress`). Série com o registro de um episódio visto até o fim: o botão segue o episódio seguinte (`getNextEpisode`, chamada na abertura da página, sem exigir que o episódio visto ainda esteja pronto): "Assistir, T1:E4" (link para ele, se está pronto); "Assistir, T1:E4" desligado, com o motivo, se ele está em preparo ("Versões em preparo") ou ainda não tem arquivo ("Estreia em 7 de janeiro de 2027", data futura, ou "Ainda não está no acervo"; a data de estreia vem dos episódios da temporada aberta, então um episódio de outra temporada cai em "Ainda não está no acervo", limite conhecido); e "Assistir de novo, T1:E1" (o primeiro episódio com versão pronta da temporada aberta) quando o visto era o último. Se `getNextEpisode` falha, o botão cai para "Assistir, T1:E1". Sem nada para tocar, ou com o próximo episódio desligado, o botão fica com `aria-disabled` (com o rótulo da ação, por exemplo "Assistir, T1:E3"), desenhado sem fundo, com contorno tracejado e texto apagado, ligado por `aria-describedby` ao motivo (`role="status"`, com ícone de alerta, logo abaixo do botão no celular e embaixo da linha de ações no desktop), e "Assistir junto" fica desligado; a lista de episódios continua clicável.
- Barra de progresso nos cards, como nos streamings (`lib/assistir/WatchBar.svelte`): fina, na cor de destaque, no pé da imagem. No card de episódio, a do vídeo dele (cheia quando visto; registro antigo, só do título, vale para o episódio dele). No cartaz do título (catálogo, Início, prateleiras), onde parou pelo registro do título, e nada quando visto até o fim. O leitor de tela ouve ", visto" ou ", parou em 42%".
- "Assistir junto" (`WatchTogether`) fica ao lado e abre o diálogo da sala para o mesmo vídeo do botão principal, sempre do início, com o episódio no nome ("Noites de Cobre, T1:E3").
- Trailer (`lib/titulo/Trailer.svelte`, `trailer.ts`): com `trailerKey`, o botão secundário "Trailer" entra depois de "Assistir junto" (série ainda sem episódio: sozinho, no lugar das ações). Abre um `<dialog>` modal (fundo inerte, Esc, o botão "Fechar trailer" ou um clique no fundo escurecido fecham; o foco volta ao botão) com o player `https://www.youtube-nocookie.com/embed/<chave>?autoplay=1&rel=0` em 16:9, até 1280px de largura e limitado pela altura da tela, a largura toda no celular. O `<iframe>` só é criado com o diálogo aberto (nada carrega do YouTube antes do clique) e é destruído ao fechar, o que para o som; tem `title` "Trailer de <nome>", `allow="autoplay; encrypted-media; picture-in-picture; fullscreen"`, `allowfullscreen` e `referrerpolicy="strict-origin-when-cross-origin"`. `trailerEmbedUrl` recusa chave fora de `^[A-Za-z0-9_-]{6,20}$` (devolve null e o botão não aparece). A CSP da API libera em quadro só esse domínio. O quadro carrega com `enablejsapi=1&origin=<origem da página>`; ao carregar, o diálogo manda ao player (`postMessage` só para `https://www.youtube-nocookie.com`) o `listening` e o pedido do evento `onError`. Se o player avisa erro (vídeo removido, privado ou sem permissão de incorporar; `isPlayerError` aceita só essa origem e essa janela), o quadro dá lugar a um recado centrado (`role="alert"`): "Este trailer não está disponível aqui", o porquê e os botões "Abrir no YouTube" (`https://www.youtube.com/watch?v=<chave>`, nova aba) e "Fechar". Enquanto o player funciona, a barra do diálogo traz o link "Abrir no YouTube" ao lado do fechar, a saída para quando o aviso não chega.
- Logo (`lib/titulo/TitleName.svelte`): com `logoUrl`, o `h1` da página traz a imagem do logo com o nome como `alt` no lugar do nome em texto (o `h1` segue sendo o título da página para leitor de tela). Tamanho limitado por `--logo-w` e `--logo-h` de quem usa (aqui até 80px de altura no celular e até 460 x 150px no desktop), `object-fit: contain`, alinhado à esquerda, com sombra discreta para ler sobre o fundo. Imagem que falha volta ao nome em texto; sem logo, nada muda.
- Estados: esqueleto; 404 "Título não encontrado" com volta ao catálogo; episódio sem versão com o card sem link e o porquê embaixo, ligado por `aria-describedby`.
- Acessibilidade: diálogo modal com foco inicial no nome, Esc cancela, foco volta a quem abriu (o do trailer abre com o foco no "Fechar trailer" e se chama "Trailer de <nome>"); o botão principal e os cards são links (Tab, Enter), com foco visível.
- Critérios: trocar temporada recarrega episódios; o botão principal e o card abrem `/assistir/<vídeo>`; criar sala navega para `/sala/{id}`.
- Rotas da API: `getTitle` (com `quality`, `audio`, `trailerKey` e `logoUrl`), `getSimilar`, `getCollection`, `listSeasons`, `listEpisodes`, `getPlayable`, `getNextEpisode`, `createRoom`.

## Assistir (`/assistir/[id]`)

- Problema: ver um vídeo sozinho, sem criar sala, e voltar depois ao ponto em que parou. `[id]` é o id do vídeo (playable), o mesmo de `/sala` e do `getPlayable`.
- Requisitos: o `Player` sem sincronia (sem socket e sem `createRoomSync`), com a mesma fonte que a sala usa (`pickRoomSource`); cabeçalho com o link de volta ao título (`/titulo/id`; "Detalhes do título" no filme, "Episódios e detalhes" no episódio), o nome do título e, em episódio, "T1:E3" e o nome do episódio (`episode` do `getPlayable`; sem nome, só o código). Filme: ano e duração (a da fonte; sem ela, a do TMDB) e a sinopse em até 3 linhas. Episódio: abaixo do cabeçalho, o cartão "Próximo episódio" (link para `/assistir/<próximo>`, de `loadUpNext`) ou, sem versão pronta, o aviso "T1:E3 ainda não está pronto". Ao abrir, tenta tocar; com o autoplay bloqueado o player fica parado no play. O progresso fica só no navegador (`localStorage`, sem conta nem servidor; além do registro do título, uma cópia por vídeo em `friend-cine:progresso-video:<vídeo>`, que a lista de episódios lê): grava a posição a cada 5 s tocando, na pausa, ao esconder a aba, ao sair da página (navegação e fechar) e ao parar. Abaixo de 5 s não grava. Visto a partir de 95% da duração (sem duração, nunca): o registro passa a "visto", no filme o botão do título vira "Assistir de novo" (na série o botão do título passa ao episódio seguinte, ver o botão principal em Título) e o vídeo abre do início. Ao abrir um vídeo com registro não visto, o vídeo salta para a posição gravada e uma faixa "Retomando de 12:34" com o botão "Começar do início" fica por 8 s no canto de cima do vídeo; "Começar do início" volta o vídeo a 0 e some com a faixa.
- Sem `localStorage` (bloqueado ou cheio): ler devolve "sem registro" e gravar não faz nada, sem erro na tela; o vídeo sempre começa do início e o botão do título fica em "Assistir". Registro corrompido ou fora do formato vale como ausente.
- Tela do fim (`EndScreen`, a mesma da sala, sem sugestões de membros): quando o vídeo acaba, o registro vira "visto" (posição igual à duração; sem duração conhecida, a posição de agora) e a tela abre sobre o player, com o foco na ação principal. Há próximo episódio pronto (`loadUpNext`, em paralelo com o carregamento do vídeo): "Começa em 10 s" com "Cancelar" e "Começar agora"; ao chegar a 0, vai para `/assistir/<próximo>`. "Cancelar" tira a contagem e deixa o botão "Assistir" no próximo; "Começar agora" e o "Assistir" vão direto. Próximo ainda sem versão pronta ou fora do acervo: sem contagem, com o aviso ("T1:E3 ainda não está pronto" ou "ainda não está no acervo"); sem próximo, o bloco do próximo nem aparece, e fica só o resto da tela. Seguem "Continua em", "Da coleção" e "Parecidos", quando existem; filme abre o player, série abre `/titulo/id`. No rodapé: "Assistir de novo" (fecha a tela, volta ao 0:00 e toca), "Procurar no catálogo" (`/catalogo`) e "Fechar" (o player fica parado no fim, e dar play de novo recomeça do 0:00, com a tela voltando no próximo fim). Navegar para outro vídeo ou sair da página no meio da contagem a cancela.
- O `Player` continua montado ao ir para o próximo episódio (a rota não o recria): a tela cheia sobrevive à contagem, o quadro, marcado com `aria-busy`, e o cabeçalho continuam os do vídeo antigo até o `getPlayable` do novo chegar, e então o `src` é trocado; a retomada e o play acontecem no `canplay` do vídeo novo, e o foco volta ao player (se estava no corpo da página). Ao sair da página por navegação, o vídeo antigo é pausado, já que o rastreio dele foi solto.
- "Abrir como sala" (botão no cabeçalho, só com o player pronto e fora da tela do fim): pausa o vídeo, congela a posição de agora em segundos inteiros (vídeo que já terminou: 0:00) e abre o diálogo "Abrir como sala" (o `WatchTogether`, com o título e o episódio no nome); "Cancelar" ou Esc fecham e, se estava tocando, voltam a tocar; trocar de vídeo (também pelo Voltar do navegador) fecha o diálogo. "Criar sala" manda `startAt` no `createRoom` (só no corpo do pedido, nunca na URL), navega para `/sala/id` e a sala chega pausada naquela posição com a janela "Compartilhar a sala" aberta; ao fechar a janela, a sala volta a tocar (uma vez; voltar à mesma sala depois não repete). A sala criada pelo "Assistir junto" do título não leva `startAt` e nasce em 0:00, pausada, sem tocar ao fechar a janela.
- Limites conhecidos: entre o fim do vídeo e a chegada dos dados do próximo episódio a tela mostra o último quadro com a contagem em "Começa em 0 s"; dados do "A seguir" que chegam depois do fim do vídeo não armam a contagem (a tela mostra "Assistir" no próximo); com a API de sala real, o play ao fechar a janela depende de a sala já ter entregado o membro (`meId`) e não foi verificado.
- Player sob toque (sala e assistir): com os controles à mostra há um botão grande de play/pausa no meio do vídeo (um pouco acima do centro, longe da barra de posição); tocar no vídeo mostra ou esconde os controles, e dois toques nas laterais pulam 10 s. Em tela cheia os controles e os selos respeitam as margens seguras (entalhe, barra de gestos). A tela cheia no celular deita o vídeo e o segura em paisagem (`screen.orientation.lock('landscape')`, sem depender da rotação automática do aparelho; o iPhone, sem essa função, usa a tela cheia nativa) e sair dela solta a orientação; deitar o aparelho com o vídeo tocando entra em tela cheia sozinho, quando o navegador deixa (ele pode recusar sem um toque recente). O botão de qualidade usa o ícone "HD".
- Estados: carregando ("Abrindo o vídeo", na moldura 16:9 do player com o título em esqueleto, para a página não pular); 404 "Vídeo não encontrado" com ida ao catálogo; erro com tentar de novo; vídeo sem versão pronta ("Este vídeo ainda não tem uma versão pronta", com "Abrir o título").
- Acessibilidade: a faixa de retomada é `role="status"`; "Começar do início" e o link de volta têm alvo de 44px e foco visível; o `Player` mantém o teclado e os rótulos de sempre. No celular o vídeo vai de borda a borda; de 900px em diante a coluna do vídeo cabe na altura da janela, sem cortar os controles.
- Critérios: tocar, pausar e recarregar retoma do ponto gravado; sair por navegação ou fechar a aba grava a última posição; trocar de vídeo na mesma rota mantém o player montado, troca o `src` e lê o registro de novo no `canplay`.
- Rotas da API: `getPlayable` (a mesma resposta traz `episode`: temporada, número e nome, nulo em filme), `getNextEpisode`, `getSimilar` e `getCollection` (a tela do fim, por `loadUpNext`), `getTitle` (ao escolher um item da tela do fim) e `createRoom` (pelo diálogo "Abrir como sala").

## Editor (`/admin/titulos/[id]`)

- Problema: o dono corrige metadados e cuida de versões e faixas.
- Onde: dentro do `/admin`, aberto pela linha da lista de Títulos ou pelo "Editar" da página do título (só com `catalog.write` ou `media.manage`); o endereço antigo `/titulo/<id>/editar` leva para cá. O topo traz "Títulos" (volta à lista) e "Ver no site"; apagar o título volta à lista. O vazio "Nenhum vídeo ainda" só oferece a Entrada a quem pode abri-la. A barra de salvar fica presa ao rodapé, ao lado da lateral, e as linhas de faixa passam a uma coluna quando a coluna do editor é estreita.
- Requisitos: dados do título com busca TMDB (`tmdbSearch`, `tmdbDetails`); versões e vagas; áudios e legendas com padrão e rótulos; fontes (informação e remoção, com confirmação); envio do arquivo próprio e troca do original por tus.
- Classificação do título (`MetadataForm`): Formato em pílulas (Filme, Série, Outro; só `series` tem temporadas, Anime é categoria); Categorias (só as que existem, sem criar), Gêneros (sugere os que cabem nas categorias marcadas, com o caminho pelos pais; nome novo cria o gênero em pt-BR), Tags (palavras soltas; sugere as que têm título e as ligadas às palavras-chave do TMDB do título) e Coleções (cada uma com o papel do título nela: principal, prequel, sequência, spin-off, especial, crossover, relacionado; a coleção do TMDB aparece como sugestão). Ao escolher um resultado do TMDB, categorias e gêneros vêm da tradução do servidor (`suggested`), a coleção do TMDB entra, e as palavras-chave aparecem num grupo "Do TMDB" para adicionar uma a uma ou todas.
- Classificação indicativa (`MetadataForm`): pílulas "Automática" e L, 10, 12, 14, 16, 18 (cada faixa com a cor dela e nome "Classificação 14" para leitor de tela, alvo de 44px). Enquanto a automática vale, a pílula diz qual é ("Automática (14, do Brasil)", "Automática (12, dos EUA)"); com a escolha à mão gravada o contrato não traz a automática, e a pílula diz só "Automática". O campo só vai no PATCH se o dono mexeu: a faixa grava a origem `manual`, "Automática" manda `ageRating: null` e o título volta na hora à regra do TMDB.
- Dados do TMDB (`TmdbRefresh`): seção com o botão "Atualizar dados do TMDB" (`refreshTitleTmdb`), só em título com `tmdbId`, acima da de temporadas. Relê classificação, nota, frase, situação, estreia e países; nome, sinopse, imagens e a classificação escolhida à mão ficam. Mesmo padrão do botão das temporadas: `aria-busy` e "Atualizando…" sem `disabled`, guarda contra o segundo clique, "Dados atualizados" em `role="status"`, erro da API em `role="alert"`. A resposta atualiza o título na tela (a pílula "Automática" inclusive) sem desmontar o formulário nem perder a edição não salva.
- Faixas: `LanguageSelect` (lista curta, o código atual se estiver fora dela e "Outro…" para digitar) em cada áudio e legenda; salva na hora e preenche o rótulo só se vazio. `SubtitleUpload` (botão "Enviar legenda": `.srt`/`.vtt`, idioma, rótulo que acompanha o idioma até ser editado, arquivo de destino só se houver arquivo próprio; UTF-8 e, se falhar, windows-1252). `SubtitleTracks` mostra o chip "Enviada" e o botão Apagar (com `Confirm`) nas legendas enviadas.
- Fontes (`SourcesInfo`): botão "Refazer miniaturas e prévia" por arquivo; desabilitado como "Na fila…" com job ativo e ausente enquanto o arquivo não tem largura e altura (a mesma condição do 409 da API).
- Temporadas e episódios do TMDB (`TmdbEpisodesSync`): só aparece em série com `tmdbKind` `tv` e `tmdbId` (filme, série sem TMDB e "outro" não têm a seção), mesmo sem temporada nenhuma, que é o caso principal. Diz "Troca nomes, sinopses e imagens dos episódios pelos do TMDB, inclusive o que foi escrito à mão. O que o TMDB não tem fica como está." e tem o botão "Atualizar pelo TMDB" (`syncTitleTmdb`). Enquanto o pedido roda o botão fica com `aria-busy="true"` e "Atualizando…", sem `disabled` (controle desabilitado perde o foco) e com uma guarda contra o segundo clique; no fim a tela relê as temporadas e os episódios, mantendo a temporada e o episódio escolhidos e a edição não salva do formulário (se a temporada escolhida sumiu, vai para a de abertura, a primeira com arquivo), e só então mostra o resultado, em `role="status"`: "2 episódios atualizados, 3 novos" (singular: "1 episódio atualizado, 1 novo"); "atualizados" são só os que mudaram. Erro (409 "Este título não tem série do TMDB", 503 e outros) aparece em `role="alert"` com a mensagem da API. O pedido pode demorar (uma ou duas leituras ao TMDB por temporada) e o cliente não tem tempo limite.
- Navegação na página: "Voltar ao título" com seta, no padrão do assistir (alvo de 44px). Abaixo do título, um índice de seções em pílulas com âncoras (Dados, TMDB, Versões, Áudios, Legendas, Arquivos de origem, Remover; só as que a página mostra), que no celular rola na horizontal até a borda da tela; a seção chega logo abaixo do cabeçalho fixo.
- Alterações não salvas (`MetadataForm`): sem alteração, "Salvar" e "Sem alterações" ficam no fim do formulário. Com alteração (e durante o envio), a mesma barra se prende ao rodapé da tela, em toda largura e acima da margem segura de baixo: "Alterações não salvas" à esquerda, Desfazer e Salvar à direita; o encaixe dela no formulário fica reservado e a página ganha folga embaixo. Desfazer volta ao que está salvo e passa o foco ao Salvar. Abrir a página não a marca como alterada. Sair por link interno pergunta "Sair sem salvar?"; fechar a aba usa o aviso do navegador; as âncoras do índice não perguntam.
- Estados: salvando por campo, erro junto ao controle, confirmação antes de remover.
- Acessibilidade: `Confirm` com foco em Cancelar; botões de ícone com rótulo.
- Critérios: salvar muda o título; remover fonte pede confirmação; padrão de áudio e de legenda são exclusivos.
- Versões (`VersionSlots`): a original aparece no degrau dela, com a resolução no nome ("Original 1080p"); abaixo ficam só as posições menores, com "Gerar" (ou "Tentar de novo"). Posição igual ou maior que a original só aparece se já tem arquivo próprio, acima da original; o envio para as que não aparecem fica numa linha à parte ("Enviar arquivo 2160p"). Original ainda sem análise: todas as posições, como antes.
- Legenda forçada: no menu do player ela aparece como "Português (Brasil), forçada", com ou sem rótulo (o manifesto põe o sufixo; rótulo que já diz forçada ou forced não repete). A marca nasce na entrada: disposition `forced` ou "(Forced)" no título da faixa interna, e nome de arquivo com forced, forçada ou forcada como palavra separada, no envio pelo editor e na legenda do torrent. A tecla C liga a primeira legenda não forçada (a forçada só quando é a única).
- Retomada: o assistir retoma pelo registro do próprio vídeo (`readVideoProgress`), o mesmo que a barra do episódio mostra; o registro do título só diz qual foi o último episódio visto.
- Rotas da API: `getTitle`, `updateTitle`, `listCategories`, `listGenres`, `listTags`, `listCollections`, `getPlayable`, `updateAudioTrack`, `updateSubtitleTrack`, `addSubtitle`, `deleteSubtitleTrack`, `refreshThumbnails`, `deleteSource`, `tmdbSearch`, `tmdbDetails`, `syncTitleTmdb`, `refreshTitleTmdb`, `listSeasons`, `listEpisodes`; envio em `UPLOAD_PATH` (tus).

## Entrada (`/admin/entrada`)

- Problema: classificar arquivos novos sem digitar tudo, e saber de relance o que falta decidir.
- Onde: dentro do `/admin`, para quem tem `incoming.manage` ou `torrent.manage`; `/entrada` leva para cá, com a query string. Abaixo de 760 px, com algo marcado, Descartar e Confirmar vão para o rodapé.
- Hierarquia (de cima para baixo, igual no desktop e no celular):
  1. Cabeçalho com o placar ("6 arquivos esperando: 5 prontos, 1 para revisar.", `tallyText`) e, à direita, "Escolher arquivos" e "Colar link magnético" compactos. Soltar arquivos vale em qualquer parte da página; durante o arrasto, um véu de tela cheia diz "Solte para enviar" (sem animação com movimento reduzido; o véu não captura o ponteiro).
  2. "Chegando", só quando há envios, torrents ou erro de torrents: cartões em grade (`auto-fill`, mínimo 340 px). O torrent que espera a escolha dos arquivos vem primeiro, ocupa a linha inteira e tem a borda em tom de destaque; o que baixa mostra o percentual grande no topo do cartão.
  3. "Para classificar", em triagem: cada arquivo é uma linha curta com o destino sugerido em negrito (nome do título e "T2 E3" quando é episódio), se é "Já no catálogo" ou "Título novo, filme", quantas legendas do torrent estão marcadas, o nome do arquivo e o tamanho, e um estado (`rowState`): "Pronto", o motivo de revisão (o primeiro problema de `validateRow`, inclusive "Esse episódio já tem arquivo; troque a original pelo editor."), o erro do último envio (`role="alert"`) ou "Classificando". Ações por linha: "Confirmar" (só quando pronto) e "Revisar", que abre o formulário completo embaixo da linha e põe o foco na busca (título existente) ou no nome (título novo). O formulário fechado só fica escondido, então nada do que foi preenchido se perde. O formulário começa pelo campo "Id do IMDb" com "Aplicar": colar o id `tt…` ou o endereço da página do título ou do episódio regrava a sugestão pelo TMDB (`identifyIncoming`) e refaz a linha, mantendo a marcação; texto sem id mostra a mensagem sem ir ao servidor, e o foco volta ao campo ao terminar.
  4. "Legendas soltas", discreta, no fim.
- Lote: a barra da lista tem a caixa "marcar todos os visíveis" (na coluna das caixas das linhas), o filtro "Todos / Prontos / Para revisar" com contagens, e "Selecionar os prontos". Com algo marcado, mostra "N selecionados", "Descartar" e "Confirmar N". Quem entra no filtro é decidido no clique (a linha que muda de estado durante a revisão não some), e trocar o filtro desmarca o que saiu da vista: o lote nunca age sobre linhas escondidas. A barra gruda sob o cabeçalho no desktop. Abaixo de 760 px ela não gruda; com algo marcado, uma barra fixa no rodapé, acima da margem segura, traz a contagem, "Descartar" e "Confirmar", e a do topo fica com a contagem e "Desmarcar".
- Sugestão: a que casa com título existente já vem apontando para ele, primeiro pelo TMDB (`existing` da listagem; a tela busca o título com `getTitle`, uma vez por título distinto, para mostrar categorias e gêneros) e depois pelo nome. `existing` e o aviso de episódio com arquivo são lidos na carga e não se atualizam depois de classificar outro arquivo do mesmo episódio; o 409 do confirmar cobre esse caso.
- Estados:
  - Vazio (nada esperando nem chegando): a lista vira o convite, uma área de soltar grande com as três portas, "Do seu computador" (Escolher arquivos), "Por torrent" (Colar link magnético) e "Pela pasta importar" (o que cai em `importar/` entra sozinho; "Verificar de novo" relê a lista). Sem itens mas com algo chegando, uma frase diz que aparecem ao terminar.
  - Carregando: esqueleto de linhas.
  - Erro de carga: `ErrorState` com "Tentar de novo" (lista já carregada: aviso de que pode estar desatualizada). Se os torrents não carregam, "Chegando" aparece com o erro e "Tentar de novo" em vez de sumir.
  - Erro ao confirmar: a linha fica com a mensagem do servidor no lugar do estado e "Revisar"; as que deram certo saem, e o anúncio diz "N arquivos classificados, M com erro."
- Foco: quando o botão que tinha o foco some (confirmar uma linha, baixar um torrent, fechar o campo do magnet), a recuperação global de foco leva ao vizinho mais próximo; o campo do magnet e o cartão do torrent devolvem o foco ao próprio botão ou cartão quando o foco estava neles.
- Alvos de toque: as caixas de seleção são desenhadas em 20 px, e o alvo é o rótulo em volta (44 px na caixa da linha e na do topo; a linha inteira em legendas e arquivos do torrent). Enter na busca de títulos só busca, nunca confirma.
- Acessibilidade: campos agrupados em `fieldset` com legenda; caixa e botões com o nome do arquivo; "Revisar" com `aria-expanded` e `aria-controls`; o filtro é um grupo de botões com `aria-pressed`; a contagem da seleção é `aria-live`.
- Critérios: nunca mostra caminho de disco; classificar envia `titleId` ou `newTitle`, nunca os dois.
- Rotas da API: `listIncoming`, `classifyIncoming`, `discardIncoming`, `listTitles`, `getTitle`; envio tus.
- Lógica pura: `lib/entrada/incoming-view.ts` (`rowState`, `destinationOf`, `tallyText`, `validateRow`, `toClassify`).

## Coleções (`/colecoes`)

- Problema: ver as coleções do acervo.
- Requisitos: só leitura. Só as coleções de topo (`listCollections` com `root=1`), agrupadas por tipo (Universos, Franquias, Sagas, Coleções temáticas, Estúdios), cada uma um cartão com a imagem e a contagem, que leva a `/colecao/<id>`. Quem tem `collections.manage` vê também o atalho "Gerenciar as coleções" (para `/admin/colecoes`); os outros não veem nada de gestão.
- Estados: esqueleto; vazio; erro com tentar de novo.
- Rotas da API: `listCollections`.

## Coleções na administração (`/admin/colecoes`, `/admin/colecoes/[id]`)

- Problema: criar, ordenar e apagar coleções.
- Lista (`/admin/colecoes`, com `collections.manage`): os mesmos cartões, agora levando a `/admin/colecoes/<id>`; "Nova coleção" (nome em pt-BR e o tipo em pílulas; abaixo de 720 px o formulário fica recolhido atrás do botão "Nova coleção", que o abre e põe o foco no nome, para a lista aparecer na primeira tela; ao criar, abre a página da coleção nova) e "Buscar coleções no TMDB" (`fillCollectionsFromTmdb`, mostra quantos títulos entraram).
- Página da coleção (`/admin/colecoes/<id>`): trilha "Coleções" com os pais, o nome, o tipo, a contagem e "Ver no site" (`/colecao/<id>`); e os painéis de edição: nome (pt-BR) e tipo; itens (buscar título ou coleção para pôr, tirar, subir, descer e escolher o papel, cada ação anunciada em `role="status"`; Enter na busca só busca); imagem (o pôster e o fundo de um título da coleção ou das de dentro dela); e apagar (os títulos e as filhas continuam no catálogo), com confirmação.
- Estados: esqueleto; coleção inexistente; vazia; erro. Pôr uma coleção dentro dela mesma ou de uma neta mostra o 409 da API.
- Rotas da API: `listCollections`, `createCollection`, `fillCollectionsFromTmdb`, `getCollection`, `updateCollection`, `deleteCollection`, `listTitles` (`collection`).

## Coleção (`/colecao/[id]`)

- Problema: assistir uma coleção na ordem certa.
- Requisitos: o visual segue o tipo. Universo e estúdio mostram um trilho por coleção filha (e "Outros títulos" ou "Títulos" para os itens soltos); franquia e saga mostram os títulos numa lista numerada, com o papel de cada um e a troca "Ordem da história" / "Ordem de lançamento"; tema mostra uma grade. Trilha "Onde esta coleção está" com os pais. A página é só de leitura: quem tem `collections.manage` vê "Editar coleção" (e, na coleção vazia, "Adicionar itens"), que levam a `/admin/colecoes/<id>`.
- Estados: esqueleto; coleção inexistente; vazia; erro.
- Rotas da API: `getCollection`.

## Classificação (`/admin/classificacao`)

- Problema: o dono cuida dos nomes que os títulos usam para se organizar.
- Onde: dentro do `/admin`, para quem tem `classification.manage`; `/classificacao` leva para cá.
- Requisitos: três abas (Categorias, Gêneros, Tags) com setas, Home e End. Categorias: criar, renomear, subir, descer e apagar. Gêneros: árvore com filhos e categoria; criar (também "Novo filho"), editar (nomes, pai e categoria) e apagar (os filhos sobem para a raiz). Tags: lista filtrável com a contagem de títulos, renomear e apagar (a tag sem título continua até o dono apagá-la). Todo nome tem pt-BR e en (`names`); a tela mostra o pt-BR e, sem ele, o en.
- Dados do TMDB de todos: a ação saiu desta tela e está em Configuração, na seção Manutenção (`/admin/configuracao`), com o mesmo comportamento.
- Estados: esqueleto; vazio; erro com tentar de novo; `Confirm` antes de apagar, dizendo em quantos títulos ela está.
- Rotas da API: `listCategories`, `createCategory`, `updateCategory`, `deleteCategory`, `listGenres`, `createGenre`, `updateGenre`, `deleteGenre`, `listTags`, `updateTag`, `deleteTag`.

## Fila (`/admin/fila`)

- Problema: ver o que a máquina está processando e o que travou.
- Onde: dentro do `/admin`, para quem tem `queue.manage`; `/fila` leva para cá. A saúde do servidor (métricas e gráficos) não fica mais aqui: está no painel `/admin`.
- Hierarquia, de cima para baixo: título com a frase do momento ("2 tarefas em andamento, 2 esperando a vez, 1 falhou." ou "Nada em andamento agora."); a faixa de disco baixo; o quadro "Uma tarefa falhou" / "n tarefas falharam", tingido de erro, com o erro e "Tentar de novo" (só aparece com falhas); "Agora", com as três raias lado a lado a partir de 1100 px (empilhadas abaixo disso; sem nada ativo, a linha "GPU, CPU e disco estão livres"); "Terminadas há pouco" (prontas e canceladas, até 10). Fila sem nenhuma tarefa mostra o estado vazio no lugar dos três blocos. O conteúdo ocupa a largura da moldura, até 1440 px.
- Requisitos: raias por recurso (GPU, CPU, Disco) com a tarefa em andamento destacada num quadro e as que esperam numeradas na ordem de chegada; concluídos, falhos e cancelados; progresso, velocidade e tempo restante; cancelar (pede confirmação num diálogo, porque descarta o que já foi feito) e tentar de novo; no celular a barra ocupa a largura do texto com o percentual na ponta, e "Cancelar" fica no alto, junto do nome; atualização ao vivo pelo socket `/jobs`.
- Estados: vazio por pista; erro de carga; reconexão sem perder a lista.
- Critérios: evento do socket atualiza a linha sem recarregar.
- Faixa de disco baixo (acima do quadro, `lib/fila/DiskStrip.svelte`, texto de `stripText` em `lib/fila/disk.ts`): quando o livre do servidor fica abaixo da reserva, mostra "Conversões paradas: pouco espaço no disco (6 GB livres, reserva de 10 GB)." num aviso em cor de aviso, `role="status"`, sem tirar o foco nem bloquear nada. Lê `getDisk` ao abrir, a cada 30 s (só com a aba visível) e quando a lista de jobs muda de tarefa ou de estado; sumiu o aviso quando o disco está bom ou a leitura falha. No modo simulado, `/admin/fila?disco=baixo` mostra a faixa, `/admin/fila?fila=vazia` mostra a fila sem tarefas e `/admin/fila?fila=sem-falha` tira a tarefa que falhou.
- Rotas da API: `listJobs`, `cancelJob`, `retryJob`, `getDisk`; socket `/jobs`.

## Atividade (`/admin/atividade`)

- Problema: saber quem mudou o quê.
- Onde: dentro do `/admin`, para quem tem `activity.read`; `/atividade` leva para cá, com os filtros da query string.
- Requisitos: linha do tempo com ator, ação, resumo e diferença antes e depois; filtros (Tipo e Pessoa, lado a lado também no celular; numa coluna fixa à esquerda a partir de 1100 px).
- Estados: vazio; erro; carregar mais.
- Critérios: cada item mostra o diff legível, sem JSON cru.
- Rotas da API: `listActivity`.

## Contas (`/admin/contas`)

- Problema: quem entra na administração, com que cargo, e o que fazer quando alguém sai ou esquece a senha.
- Onde: dentro do `/admin`, para quem tem `accounts.manage`.
- Requisitos: lista densa com usuário, nome mostrado, cargo, estado (Ligada ou Desligada), último acesso (relativo, com a data no `title`; "Nunca entrou") e o selo "Troca de senha pendente". Em tabela quando a coluna de conteúdo passa de 940 px; abaixo disso cada conta vira um cartão com os rótulos escritos (Cargo, Estado, Último acesso), sem rolagem horizontal da página. "Nova conta" abre um diálogo com usuário (minúsculo; usuário repetido volta como erro do campo), nome mostrado (opcional, vazio vale o usuário), senha inicial (mínimo de 8 caracteres) e cargo; o texto diz que a conta nasce com a troca de senha obrigatória no primeiro acesso. "Editar" muda nome e cargo. "Repor senha" pede a senha nova (mínimo de 8) e avisa que as sessões da conta caem e que a pessoa troca a senha no próximo acesso. "Encerrar sessões", "Desligar" e "Ligar" pedem confirmação nomeando a conta. A própria conta vem marcada "você", sem "Repor senha" nem "Desligar" (a API recusa os dois) e com a indicação de usar "Trocar senha"; "Encerrar outras sessões" preserva a sessão em uso.
- Diálogos (`lib/admin/Modal.svelte`): o formulário é o do diálogo, então Enter num campo envia só ele; o foco abre no primeiro campo (ou em "Cancelar", nas confirmações) e volta ao botão que abriu; Esc e "Cancelar" fecham; o erro da API (última conta gestora, desligar a si mesma, usuário repetido) aparece dentro do diálogo, em `role="alert"`, e o campo envolvido fica com `aria-invalid` e `aria-describedby`. Depois de salvar, o aviso em `role="status"` vem com a lista já atualizada.
- Estados: esqueleto; erro com tentar de novo (com a lista já na tela, o erro de uma recarga aparece acima dela e a lista segue); vazio.
- Rotas da API: `listAccounts`, `listRoles`, `createAccount`, `updateAccount`, `resetAccountPassword`, `endAccountSessions`.

## Cargos (`/admin/cargos`)

- Problema: dar a cada conta só as permissões que ela precisa.
- Onde: dentro do `/admin`, para quem tem `accounts.manage`.
- Requisitos: lista com o nome, o selo "Sistema" nos cargos de sistema, quantas contas usam, quantas das 11 permissões tem e o resumo delas pelo nome ("Catálogo, Entrada, Mídia e Coleções"; "Todas as permissões"; "Nenhuma permissão"). "Novo cargo" e "Editar" abrem o diálogo com o nome e as permissões em caixas de marcar, em três grupos (Catálogo; Entrada e fila; Servidor e contas), cada uma com um nome e uma frase em português (`lib/admin/permissions.ts`; a frase é a descrição da caixa por `aria-describedby`). Cargo de sistema não muda de nome; o Administrador mostra as 11 marcadas e travadas, sem "Salvar" ("Ver permissões"). "Apagar" pede confirmação nomeando o cargo e fica desabilitado com o porquê escrito logo abaixo (ligado ao botão por `aria-describedby`): "Cargo de sistema não se apaga." ou "Em uso por 3 contas: mude o cargo delas antes de apagar." Apagado o cargo, o foco vai ao título da página, porque a linha sumiu.
- Estados: esqueleto; erro com tentar de novo; vazio.
- Rotas da API: `listRoles`, `createRole`, `updateRole`, `deleteRole`.

## Sessões (`/admin/sessoes`)

- Problema: ver quem está dentro e tirar alguém de lá na hora.
- Onde: dentro do `/admin`, para quem tem `accounts.manage`.
- Requisitos: as sessões abertas de todas as contas, a mais recente primeiro: conta (nome e usuário), criada e vista por último (relativos, com a data no `title`), endereço e navegador em forma curta ("Chrome no Windows", `browserOf` em `lib/admin/display.ts`), com o texto cru do navegador abrindo por baixo (`<details>`, que também funciona no toque). A sessão de quem está olhando vem marcada "esta sessão". "Encerrar" pede confirmação nomeando a conta e o navegador; encerrada, a linha sai, o aviso diz qual e o foco vai ao título. Encerrar a própria avisa que a pessoa sai da administração; feito isso, a moldura do `/admin` leva ao `/login` (com `?next=` para voltar a esta tela).
- Estados: esqueleto; erro com tentar de novo; vazio ("Nenhuma sessão aberta").
- Rotas da API: `listSessions`, `endSession`.

## Configuração (`/admin/configuracao`)

- Problema: as opções do servidor num lugar só, e as ações de manutenção que não pertencem a nenhuma outra tela.
- Onde: dentro do `/admin`, para quem tem `settings.manage`.
- Requisitos: duas seções. "Configurações" lista o que `listSettings` devolver; cada chave é um formulário próprio (Enter envia só ela) com a descrição, o valor, o padrão ("Padrão: desligado"), quem alterou por último e quando ("Usando o valor padrão" se nunca foi gravada). O campo segue o tipo do padrão: caixa de marcar para booleano, campo de texto para número (aceita vírgula decimal; vazio ou texto é recusado na tela) e para texto, e área de texto com JSON validado antes de enviar para o resto. A recusa da API (400) fica ligada ao campo. Hoje a API não registra nenhuma chave, então a seção mostra "Nenhuma configuração ainda". "Manutenção" traz a ação abaixo.
- Dados do TMDB de todos (`lib/admin/TmdbRefreshAll.svelte`, na seção Manutenção): botão "Atualizar dados do TMDB de todos". Lê a lista inteira (`listTitles` em páginas de 200), pega os que têm `tmdbId` e chama `refreshTitleTmdb` um por vez, com 300 ms entre um pedido e o próximo (cerca de 3 por segundo, bem abaixo do limite do TMDB). Progresso "Atualizando 3 de 10" em `role="status"` (com `aria-live`) e numa barra; falha conta ("1 falhou") e não para. O mesmo botão vira "Interromper" enquanto roda (o foco fica nele): para entre um título e o próximo, e o resumo diz "Interrompido: 2 de 10 atualizados.". No fim: "9 títulos atualizados, 1 falhou."; sem nenhum com vínculo, "Nenhum título com vínculo no TMDB."; erro ao ler a lista em `role="alert"`. Sair da tela interrompe. Roda só a pedido. O laço é a função pura `refreshAll` (`lib/classificacao/tmdb-refresh-all.ts`, espera e cancelamento injetados, testada). Fica em Configuração porque é uma ação de manutenção do servidor, não de organizar nomes.
- Permissão da ação: o botão chama `refreshTitleTmdb`, que a API guarda com `catalog.write`; sem ela a seção mostra a explicação no lugar do botão. O desenho dá a ação como parte de `settings.manage`, mas a rota pede `catalog.write`.
- Estados: esqueleto; erro com tentar de novo; vazio.
- Rotas da API: `listSettings`, `updateSetting`, `listTitles`, `refreshTitleTmdb`.

## Entrar (`/login`)

- Problema: a administração entra com conta; assistir, criar sala e conversar continuam só com apelido, sem conta.
- Requisitos: tela própria, sem o cabeçalho do site e sem o pedido de apelido. "Entrar" com Usuário e Senha, um aviso de que por enquanto só a administração entra por aqui e "Voltar ao site". Usuário ou senha errados dão uma mensagem só, que não diz qual dos dois falhou; depois de muitas tentativas aparece "Muitas tentativas." com o aviso de esperar. Quem já tem sessão passa direto. Depois de entrar vai para o endereço do `/admin` que a pessoa queria (`?next=`, só endereços do `/admin`) ou para o painel.
- Troca de senha (`/login/senha`): obrigatória no primeiro acesso, com a senha padrão, antes de abrir o `/admin` (a tela diz por quê e só deixa "Sair"); depois, "Trocar senha" no menu da conta. Pede a senha atual, a nova (pelo menos 8 caracteres, diferente de "admin" e da atual) e a confirmação, com o erro no campo certo. Trocar encerra as outras sessões da conta.
- Estados: botão com carregando; erro em `role="alert"`; o foco vai ao campo com problema.
- Rotas da API: `authMe`, `authLogin`, `authLogout`, `authPassword`.

## Administração (`/admin`)

- Problema: o dono cuida do acervo e do servidor num lugar só, separado do site de quem assiste.
- Moldura: lateral fixa no desktop e gaveta (botão "Menu") no celular, com o nome da conta e o cargo, "Voltar ao site", "Trocar senha" e "Sair". Sem sessão, qualquer endereço do `/admin` vai para o `/login` e volta depois; com a troca de senha pendente, vai para a troca. Não mostra o cabeçalho do site nem pede apelido. É mais densa que o site (itens de 38 px no desktop; 44 px no celular), com os mesmos tokens e componentes.
- Itens da lateral (só os que a conta pode abrir): Painel, Entrada (`incoming.manage` ou `torrent.manage`), Fila (`queue.manage`), Títulos (`catalog.write` ou `media.manage`), Coleções (`collections.manage`), Classificação (`classification.manage`), Atividade (`activity.read`), Contas, Cargos e Sessões (`accounts.manage`) e Configuração (`settings.manage`). Tela aberta pelo endereço sem a permissão mostra "Sua conta não tem acesso a esta área", dentro da moldura, com "Voltar ao painel". Endereço que ainda não tem tela mostra "Esta tela ainda está em construção".
- Painel (`/admin`): blocos, cada um só com a permissão dele: "Saúde do servidor" (`server.read`), "Fila" e "Falhas recentes" (`queue.manage`), "Entrada" (`incoming.manage`) e "Atividade recente" (`activity.read`), cada um com o atalho para a tela completa e os três estados (carregando, erro com tentar de novo, vazio). Conta sem nenhuma dessas permissões vê "Nada para mostrar aqui".
- Saúde do servidor (`lib/fila/ServerMetrics.svelte`, no painel; antes ficava no fim da Fila): duas faixas de quatro células cada, separadas por fio, que viram duas colunas quando o painel tem menos de 900 px (consulta de contêiner). "Máquina" (no cabeçalho: sistema e "ligada há", com a data): processador, memória e carga média com gráfico de linha das leituras recentes e o pico ("pico de 47% no último minuto"), e disco da pasta de dados com barra. "API" (no cabeçalho: "ligado há"): memória do processo com rss e a barra do heap contra o limite do V8 (não contra o heap reservado no momento, que vive perto do usado), tarefas em andamento e esperando, banco e codificador, versão e Node. O valor e a linha ficam verdes até 75%, amarelos até 90% e vermelhos acima; barras e gráficos marcam as faixas de 75% e 90%. A leitura (`lib/fila/metrics-poll.svelte.ts`) consulta `metrics` a cada 5 s, só com a aba visível (ao voltar, lê na hora), e mostra "Atualizado às" com a hora da leitura; a página e o painel dividem a mesma leitura.
- Gráficos (`lib/fila/Spark.svelte`): SVG puro, sem biblioteca. O histórico fica só na memória do navegador, nos últimos 5 minutos (`pushSample`), e sobrevive a sair da Fila e voltar na mesma aba; o eixo do tempo vai da primeira leitura guardada até a última (`spanOf`, `sparkPoints`), então uma pausa de aba escondida aparece como trecho reto. O gráfico é decorativo para leitor de tela: o número e o pico dizem o mesmo em texto.
- Estados das métricas: esqueleto; erro sem dados ("Tentando de novo a cada 5 segundos"); erro com dados mantém os últimos e troca o carimbo por "Sem resposta. Dados das …"; disco ou carga média ausentes mostram "—" com o porquê.
- Rotas da API: `authMe`, `listJobs`, `listIncoming`, `listActivity`, `metrics`, `getDisk`.

## Títulos na administração (`/admin/titulos`)

- Problema: achar um título para corrigir sem passar pelo catálogo.
- Requisitos: lista densa em ordem alfabética (nome, formato, ano e a melhor qualidade pronta; sem nenhuma, "Sem versão pronta"), cada linha um link para o editor (`/admin/titulos/<id>`). Busca pelo nome (espera a pessoa parar de digitar; Enter não faz nada além disso e não envia formulário), formato (Tudo, Filme, Série, Outro), qualidade e "versão pronta" (Tudo, Com versão pronta, Sem versão pronta). Busca e formato vão para a API; qualidade e versão pronta filtram o que a lista já trouxe, então, com um deles ligado, o resto da lista é carregado sozinho. Páginas de 50, com "Carregar mais". "N títulos" em `aria-live`. No celular a linha vira nome e, embaixo, formato, ano e qualidade, com alvo de 44 px.
- Estados: esqueleto; vazio ("Nenhum título ainda", com a ida à Entrada só para quem pode); nada com os filtros, com "Limpar filtros"; erro com tentar de novo.
- Limite: a lista da API ainda não traz o estado de cada versão (na fila, com falha), só a melhor qualidade pronta; por isso o filtro é "versão pronta" e não o estado da versão original.
- Rotas da API: `listTitles`.

## Salas (`/salas`)

- Problema: voltar para uma sessão em andamento.
- Requisitos: lista com pôster, nome, título e episódio, pessoas e "Entrar" (o cartão inteiro é o link; "Entrar" é um sinal discreto que acende no hover e no foco, e no celular vira só a seta); sala com senha tem cadeado e o selo "Com senha"; "Criar sala" leva ao catálogo com a dica "Escolha um título e toque em Assistir junto".
- Estados: vazio com a dica; erro; esqueleto.
- Rotas da API: `listRooms`.

## Sala (`/sala/[id]`)

- Problema: assistir em sincronia e conversar.
- Requisitos: player grande; ao lado (embaixo no celular) quem está, com "carregando" de quem está em buffer, e o chat; cabeçalho com nome da sala, título e episódio, compartilhar o link (com ou sem a senha), sair e encerrar sala (na cor de perigo, na ponta da fileira, com confirmação). No celular em pé a sala é uma tela só: o vídeo fica no topo, as abas Pessoas, Chat e A seguir preenchem o resto, e o campo de mensagem fica preso embaixo (com a margem segura); com o teclado aberto a sala acompanha a janela visual (`visualViewport`), o nome da sala some e o vídeo continua no topo. Erros da sincronia viram faixa; "A sala foi encerrada" volta para Salas. Na TV o painel lateral recolhe por botão. Autoplay bloqueado aparece de forma visível, com ação para tocar.
- Dono da sala: quem cria a sala recebe uma chave (`ownerKey`) que fica no navegador dele (`localStorage`, `friend-cine:dono:<id>`) e vai no `room:join`; ele aparece como "dono" na lista. Só o dono vê o interruptor "Todos controlam o vídeo" (ligado por padrão; `room:controls`). Desligado, quem não é dono vê "Só o dono controla o vídeo", e o play, a pausa ou o salto dele volta ao ponto da sala com o aviso. Sem o dono na sala, todos controlam e podem encerrar; com ele, só ele encerra.
- Senha (opcional): no "Assistir junto", campo "Senha (opcional)", 6 números; vazia, a sala fica aberta. O dono guarda a senha no navegador (`localStorage`, `friend-cine:senha:<id>`) e entra sem digitar. Quem abre uma sala com senha sem tê-la vê "Esta sala tem senha" no lugar do player e digita; a senha vai no `room:join` e fica só na aba (`sessionStorage`). Senha errada, ausente ou em espera (5 erros, 5 minutos) volta ao pedido com a mensagem do servidor, e a senha guardada é esquecida (sem laço de reconexão). O convite pode levar a senha no fragmento `#senha=`, que não chega ao servidor; a tela tira o fragmento da barra, válido ou não. A janela "Compartilhar a sala" mostra o link e a caixa "Enviar com a senha" (marcada a cada abertura), com "Copiar" e, onde o navegador tem, "Compartilhar". Em Salas a sala com senha tem um cadeado e o selo "Com senha"; na tela inicial, o cadeado (e ", com senha" para leitor de tela).
- Sala que continua: quem controla troca o vídeo a qualquer momento (todos recomeçam juntos do 0:00, esperando cada um carregar); qualquer membro sugere um vídeo (cartão no chat, com "Começar" para quem controla); a aba "A seguir" traz o próximo episódio, as sugestões, a coleção, os parecidos e a busca (uma série abre a escolha de episódio); no fim do vídeo, a tela do fim sobre o player faz a contagem de 10 s para o próximo episódio pronto, com "Cancelar" e "Começar agora" para quem controla; e quem cria a sala chega com a janela "Compartilhar a sala" aberta (a marca fica só na memória da aba, `lib/sala/arrival.ts`). Roteiro do simulado, no chat de qualquer sala simulada: `/sugestao <id> [apelido]`, `/fim` e `/convidado` (você passa a convidado: trocar, cancelar a contagem e mover a barra voltam `FORBIDDEN`). A `sala-serie` abre no T1:E2, cujo próximo (T1:E3) não está pronto: `/fim` ali mostra o fim sem contagem. Para ver a contagem, sugira o T1:E1 (`/sugestao 9`), toque em "Começar" e então `/fim`.
- Entrada, casamento por nome: um título do acervo só é apontado pelo nome quando o formato bate (filme com filme, série com série), o id do TMDB não é outro e, para filme, o ano é o mesmo; na dúvida a linha fica como título novo (o casamento pelo TMDB que a API devolve não mudou).
- Sala com conexões diferentes: a trava de um membro pausa a sala e espera por ele até 15 s, mas quem estoura essa espera, ou pausa a sala 3 vezes em 2 minutos, passa 3 minutos sem ser esperado: as travas dele só aparecem na lista de membros, ele segue sozinho e alcança a sala depois (`STALL_LIMIT`, `STALL_WINDOW_MS`, `SOLO_MS` em `rooms/registry.ts`). Quem entra, recarrega ou reconecta não pausa ninguém enquanto carrega: a espera só vale depois do primeiro quadro tocado. A troca de vídeo continua esperando todos.
- Qualidade no Auto (`player/abr.ts`): a partida usa a última banda medida neste navegador (`friend-cine:banda` no `localStorage`) e escolhe o nível mais alto que cabe nela com folga de 20%; sem medida, o mais alto. Partida ou seek que não toca em 8 s conta como trava e desce um nível, e repete enquanto não tocar. Subir só pelo buffer cheio, sem a banda aguentar, fica vedado por 5 minutos depois de uma descida.
- Progresso na sala: cada navegador grava o próprio progresso do vídeo que a sala toca, como no assistir; o "Continuar" e as barras passam a contar o que foi visto junto.
- Estados: carregando sala (a moldura do player e o painel no lugar); sala inexistente; sala encerrada; chat sem mensagens.
- Acessibilidade: chat é `role="log"` com campo rotulado; `Esc` fecha menus.
- Critérios: vídeo toca e `currentTime` avança; mensagem enviada aparece no chat.
- Rotas da API: `getRoom`, `getPlayable`, `getNextEpisode`, `getTitle`, `getCollection`, `getSimilar`, `listTitles`, `listSeasons`, `listEpisodes`, `closeRoom`; socket `/rooms`.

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
| Fixtures | `apps/web/src/mocks/fixtures.ts` (cada item passa pelo schema do shared; nomes levam "(SIMULADO)"). Os dados do TMDB variam para mostrar todos os badges: as seis faixas, convertida dos EUA nos títulos 2, 5 e 11, escolhida à mão no 6, sem classificação no 7 e no 12; qualidades 4K, 1080p, 720p e nenhuma; o título 1 é dublado, legendado e 5.1, o 2 só legendado. O 6 e o 12 não têm TMDB. Créditos e empresas: 22 pessoas com ids estáveis (sem foto: 3, 6, 9 e 12; a foto aponta para um pôster simulado), a Helena (1) em cinco filmes e o Pedro (13) dirigindo o 4, o 7 e o 10; o 2 tem 12 no elenco (um sem personagem), o 3 dois criadores e um canal, o 5 dois canais, o 7 três produtoras, o 9 direção sem elenco; o 6, o 8 e o 12 sem empresa. Trailer (chaves de formato válido, sem vídeo de verdade no YouTube) no 1, 2, 3 e 11; logo no 2, 7 e 11 (o destaque do início); os outros sem nenhum dos dois |
| Logo no simulado | a mídia simulada não tem logo: o handler `GET /images/logo-<id>.svg` desenha um SVG com o nome atual do título (404 para id desconhecido) |
| Classificação e TMDB no simulado | PATCH com `ageRating` grava `manual`; `null` volta à automática guardada em `autoRatings`. `refreshTitleTmdb` reaplica a automática (a manual fica), soma um voto para a troca aparecer, dá 409 sem `tmdbId` e 503 no título 7, para a tela mostrar o erro e a contagem de falhas do lote |
| Pessoas no simulado | `listTitles` filtra por `person` (elenco, direção ou criação, por `titlesWithPerson`); `getPerson` responde as 22 e dá 404 "Pessoa não encontrada" para as outras |
| Handlers | `apps/web/src/mocks/handlers.ts` (MSW), `jobs-socket.ts` (socket falso da fila), `browser.ts` |
| Servidor da mídia | `apps/web/vite.mock.ts`, plugin ativo só no modo `mock` |
| Sessão | por padrão há uma conta de administração logada; `?sem-sessao` na URL de carga simula o visitante (guardado na aba) e `?com-sessao` volta à conta. Como visitante, só o que o visitante faz na API real funciona; o `/admin` vai para o `/login` |
| Fumaça | `python apps/web/scripts/fumaca.py` |

Sem API, o `socket.io` da sala recebe 404; a sincronia local não depende dele.

Na integração com a API real: trocar `src/lib/sala/sync.ts` para re-exportar `../sync` quando a biblioteca da Sala chegar. Apagar `src/mocks` e `vite.mock.ts` não é necessário: não vão ao build (há teste e a conferência `grep -rli "msw\|mockServiceWorker\|SIMULADO" apps/web/build` deve achar 0 arquivos).

## Pendências

- Sem aparelho real: Cast, Safari e iOS, e TV (controle remoto de verdade) não foram testados.
- ABR não foi exercitado com rede lenta real.
- Envio tus concluído de ponta a ponta não foi testado (o simulado não implementa o servidor tus).
- Pedidos de mudança no shared: seção "Pedidos ao shared" do [plano](../planos/2026-12-05-web-telas.md#pedidos-ao-shared).

## Torrent na Entrada

- Problema: trazer um filme de um link magnético ou de um `.torrent` sem baixar no computador e subir de novo.
- Onde: página `/admin/entrada`, na seção "Chegando". O botão "Colar link magnético" fica ao lado de "Escolher arquivos" no cabeçalho (e na porta "Por torrent" da Entrada vazia); um `.torrent` solto ou escolhido ali vira `addTorrentFile` (lido em base64, recusado acima de 10 MB antes de enviar).
- Telas: `lib/torrent/` (`MagnetField`, `TorrentList`, `TorrentCard`, `FileTree`); funções puras em `torrent-view.ts`; lista ao vivo em `torrents-store.ts` (eventos `torrents:progress` e `torrents:changed` do socket de `/jobs`).
- Card por torrent, conforme o estado: `metadata` busca o conteúdo (aviso de "ninguém compartilhando" depois de 20 s sem pares); `choosing` mostra a árvore de arquivos com o total escolhido e o espaço livre, e "Baixar" fica sem efeito, com o motivo escrito, quando nada está marcado, o disco não comporta ou o campo "Id do IMDb (opcional)" tem texto sem id; esse campo, acima do rodapé, aceita o id `tt…` ou o endereço da página e, ao sair dele ou com Enter, mostra o título resolvido ("Filhos da Anarquia (2008), série") ou o erro, e o id vai no `startTorrent`; `queued`, `downloading` e `paused` mostram a barra de progresso, velocidade, tempo restante e pares, com Pausar, Retomar e Cancelar (cancelar pede confirmação, porque apaga o que já veio); `delivering` (transitório) mostra só a frase do estado; `done` e `canceled` mostram a frase e "Dispensar"; `failed` mostra o erro e só "Dispensar", com a frase "Dispensar apaga o que já foi baixado." (o dispensar apaga a pasta e o `.torrent` de um torrent com erro).
- Erros: o do servidor, inclusive o 507 de falta de espaço, aparece na linha do próprio card; o do magnet, na linha do campo.
- Torrent indisponível (`available` falso): o botão do magnet fica desabilitado, o `.torrent` é recusado e a tela diz "O torrent não está disponível neste servidor".
- Ao concluir um torrent, a lista "Para classificar" recarrega e mostra os vídeos entregues.
- Acessibilidade: pastas são `<details>`, cada arquivo é uma caixa de seleção rotulada, o botão sem efeito usa `aria-disabled` e `aria-describedby` (continua focável e o motivo é lido), a barra tem `aria-label`, o foco volta ao botão do magnet ao fechar o campo.

### Torrent no modo simulado

| URL | O que mostra |
|---|---|
| `/admin/entrada` | cola um magnet (`magnet:?xt=urn:btih:` mais 40 hexadecimais, `&dn=` dá o nome): vira `choosing` em 3 s com 6 arquivos; baixar leva cerca de 10 s e entrega o vídeo à Entrada |
| `/admin/entrada`, id do IMDb | o simulado só conhece `tt1124373` (a série) e `tt1284388` (T1 E1, "Piloto"); qualquer outro id responde "O TMDB não conhece esse id" |
| `/admin/entrada?disco=baixo` | "Baixar" responde 507 com a mensagem de espaço |
| `/admin/entrada?torrent=semfontes` | o magnet fica em `metadata` com 0 pares |
| `/admin/entrada?torrent=indisponivel` | `available` falso |

Estado e relógio do simulado: `src/mocks/torrents.ts` (`tickTorrents`, chamado a cada 1 s por `jobs-socket.ts`).

## Legendas do torrent

- Classificação (`IncomingRow`): a linha de um vídeo vindo de torrent que traz legendas mostra "Legendas do torrent", com uma caixa por legenda (nome, idioma, tamanho e, se já foi ligada, "Já usada em T1:E1"). Começam marcadas as do par que ainda não foram usadas (`defaultSubtitleIds`); a pessoa marca e desmarca à vontade. `toClassify` manda `subtitleFileIds` só em linha de torrent, com exatamente os ids marcados (`[]` quando nenhum); arquivo enviado não manda o campo. Com mais de três legendas, a seção começa recolhida em tela estreita (`<details>`).
- Legendas soltas (`LooseSubtitles`, no fim da Entrada): lista nome, idioma, tamanho e torrent de origem, com "Apagar" (confirmação). A seção só existe quando há soltas; ao apagar, o foco vai para a vizinha ou, sem nenhuma, ao título "Para classificar".
- Editor (`LooseSubtitlePicker`, abaixo de "Enviar legenda"): "Usar uma legenda solta" só aparece quando há soltas. Escolhe a legenda, edita idioma e rótulo, "Usar" liga e a faixa nova entra na lista; a solta continua disponível para outros vídeos.
- Se a lista de soltas não carrega, a seção mostra o erro com "Tentar de novo". A lista só é lida ao abrir a página (não recarrega sozinha quando um torrent conclui nem junto com a lista de torrents); soltas novas aparecem ao recarregar.
- O `<details>` das legendas da linha é decidido só ao montar a linha (aberto, ou recolhido com mais de três legendas em tela estreita); girar o aparelho depois não o reabre nem o recolhe.
- Ao ligar uma solta no editor não há anúncio por leitor de tela: só o foco volta ao botão e a faixa nova entra na lista.
- Lógica pura: `lib/entrada/subtitle-choice.ts`.

| URL | O que mostra |
|---|---|
| `/admin/entrada` | a linha "Noites.de.Cobre.S01E05" traz três legendas (a do par marcada, uma em inglês e uma "Já usada em T1:E1"); a seção "Legendas soltas" lista duas, uma sem torrent de origem |
| `/admin/titulos/<id>` | na parte de legendas, "Usar uma legenda solta" liga a escolhida ao vídeo |
