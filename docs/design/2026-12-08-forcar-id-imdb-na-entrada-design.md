# Forçar o título pelo id do IMDb na Entrada

Estado: aprovado pelo dono em 2026-12-08. Respostas do dono em 2026-12-08, ao pé da letra, na seção "Decisões do dono".

## Por quê

A Entrada adivinha o título pelo nome do arquivo e completa com a primeira busca do TMDB. Quando a
adivinhação erra, o card não tem como corrigir para outro título do TMDB: no modo "Título novo" só dá para
desmarcar "Usar dados do TMDB", e aí o título nasce sem os dados (sinopse, temporadas, elenco, imagens),
que depois têm de ser preenchidos no Editar.

Caso real (produção, 2026-12-08): o torrent "Sons of Anarchy 1ª Temporada (2008) …" entregou 13 arquivos
`01 - Pilot.mp4` … `13 - The Revelator.mp4`. Os 13 ficaram como filme (o `parseMediaFilename` não lê
`01 - Pilot` como episódio, e o nome do torrent não é usado); só o primeiro ganhou sugestão do TMDB, errada
("Uma Mulher Misteriosa", 2003); os outros 12 ficaram sem.

## Decisões do dono (2026-12-08)

- "hoje a aplicação ja tenta identificar e sugere, então aqui seria opicionar forçar um id, e tb para o
  torrent total, opção de forçar um id, ali na hora de subir ou colar, depois disso ele detecta torrent,
  verifica e opicionalmente ja sugere entregar um id, mas dessa vez do titulo no caso eu colaria o
  tt1124373 que é do https://www.imdb.com/pt/title/tt1124373/ representando a serie no caso, isso já daria
  muita informação para preencher e nem dependeria tanto so do editar um item do catalogo por exemplo"
- Pedido original, no card: "informar o id do titile, para forçar uma busca no imdb para trazer um id
  forçado em casos que vem erado, para ele associar corretamente as infos … para esse 01 seria o
  tt1284388".
- Desenho em dois níveis, com as três escolhas de quem desenhou (aceita endereço inteiro do IMDb; o id
  forçado vale sobre a sugestão e o do card sobre o do torrent; título novo nasce com os dados do TMDB):
  "isso mesmo".
- Adivinhação automática melhor: "pode por no backlog a melhoria de adivinhação automatica, afinal caso
  nao der certo ainda tem o forçar".
- Caminho de construção: o id gravado no servidor (não só no navegador): "sim".

## Objetivos

- No torrent, entre a prévia do conteúdo e o "Baixar", um campo opcional para o id do IMDb do título. Com
  ele, cada vídeo do torrent chega à fila já identificado.
- Em cada card da fila, um campo opcional para forçar um id do IMDb, que regrava a sugestão do card.
- Com o título identificado, classificar como "Título novo" cria o título com os dados do TMDB (o caminho
  que já existe quando a sugestão traz TMDB), e os cards seguintes da mesma série caem sozinhos em
  "Título existente" (o `existing` da listagem já casa pelo id do TMDB).

## Fora

- Melhorar a adivinhação automática (nome do torrent, pasta, `01 - Nome`) para quem não informa id: fica no
  backlog. A única leitura de nome que entra aqui é a da seção "Temporada e episódio quando o id é de
  série", que só roda quando há id forçado.
- Forçar id fora da Entrada (Editar, catálogo).
- Trocar o id do torrent depois do "Baixar": o card resolve caso a caso.
- Busca por nome no TMDB dentro do card.

## O que o TMDB devolve (medido em 2026-12-08)

`GET /3/find/{id}?external_source=imdb_id&language=pt-BR`, com a credencial da produção:

| id | resposta |
|---|---|
| `tt1124373` (série) | `tv_results: [{ id: 1409, name: "Filhos da Anarquia", first_air_date: "2008-09-03" }]` |
| `tt1284388` (episódio) | `tv_episode_results: [{ id: 63924, name: "Piloto", show_id: 1409, season_number: 1, episode_number: 1 }]` |

Um id de filme vem em `movie_results`. O resultado de episódio não traz o nome nem o ano da série: é
preciso um segundo pedido (`/tv/{show_id}`, que o cliente já faz em `details`) para montar a sugestão.

## Como funciona

### Ler o id

Aceita o código (`tt` seguido de 7 a 10 dígitos) ou um texto que o contenha (endereço do IMDb em qualquer
idioma, com ou sem barra final). Uma regra só, em `packages/shared`, usada pela tela (validar antes de
enviar) e pela API (validar de novo). Texto sem código: erro de validação "Cole um id do IMDb (tt…) ou o
endereço da página do título".

### Resolver o id

Novo método do cliente TMDB, `find(imdbId)`, que devolve uma das formas:

- filme: `{ kind: 'movie', tmdb }` (o `TmdbResult` já usado nas sugestões);
- série: `{ kind: 'tv', tmdb }`;
- episódio: `{ kind: 'tv', tmdb, season, episode }`, com `tmdb` montado do `show_id` (segundo pedido);
- nada: erro "O TMDB não conhece esse id".

TMDB sem credencial ou fora do ar: o mesmo erro de indisponível que a busca já devolve. Nada é gravado.

Rota nova `GET /api/v1/tmdb/find/:imdbId` devolvendo essa forma: a tela do torrent mostra o que o id é
("Filhos da Anarquia (2008), série") antes do "Baixar".

### No torrent

- `startTorrent` ganha `imdbId` opcional no corpo. A API resolve o id ao iniciar; id inválido ou
  desconhecido recusa o início com a mensagem acima (nada baixa com um id que não resolve).
- O resultado resolvido fica na linha do torrent, numa coluna nova (`identity`, JSON, nula por padrão):
  `{ imdbId, tmdb, season? }`. Id de episódio no torrent vale pela série e pela temporada dele; o número do
  episódio é ignorado (um torrent tem vários).
- Na entrega (`service.ts`, onde hoje cada vídeo vira `insertIncoming` com `suggestFromFilename`), com
  `identity` presente, a sugestão de cada vídeo nasce com `tmdb` = o do torrent, `suggestedKind` pelo tipo
  (`tv` → `series`), e temporada e episódio pela seção abaixo.
- Na tela, o campo fica no card do torrent no estado de escolha de arquivos, junto do "Baixar". Ao sair do
  campo (ou Enter), a tela consulta a rota de `find` e mostra o nome, o ano e o tipo, ou o erro, em linha.
  Campo vazio: o torrent segue como hoje.

### No card da fila

- Rota nova `POST /api/v1/incoming/:id/identify` com `{ imdbId }`. Resolve, regrava a `suggestion` do item
  (e o `suggested_kind`) e devolve o item como a listagem o devolve (com `existing`). Registra atividade
  ("Arquivo X identificado como Y pelo IMDb").
- Id de episódio: grava série, temporada e episódio do TMDB, que valem sobre o nome do arquivo. Id de série:
  temporada e episódio pela seção abaixo. Id de filme: temporada e episódio nulos.
- Na tela, um campo "Id do IMDb" com o botão "Aplicar" no topo do card, junto do nome do arquivo. Ao
  aplicar, o card se refaz com a sugestão nova (mesmo caminho de quando a listagem chega), inclusive
  passando para "Título existente" quando o título já está no catálogo. Erro em linha, no padrão do card.
- Item ocupado (classificando) não aceita: o campo fica desabilitado como os demais.

### Temporada e episódio quando o id é de série

Só roda com id forçado de série (no torrent ou no card), para não mudar a adivinhação de quem não informa:

1. O que `parseMediaFilename` já lê no nome do arquivo (`S01E02`, `1x02`, `- 02`).
2. Episódio: número no começo do nome do arquivo (`01 - Pilot`, `01. Pilot`, `01 Pilot`), quando o passo 1
   não achou.
3. Temporada: a do id de episódio do torrent, se houver; senão a do nome do torrent ou da pasta
   (`1ª Temporada`, `Temporada 1`, `Season 1`, `S01`); senão nula, e a pessoa preenche no card.

No caso real: série pelo `tt1124373`, temporada 1 por "1ª Temporada", episódios 1 a 13 pelo número do
começo de cada arquivo.

## Contrato e dados

- Duas rotas novas no contrato compartilhado (`tmdbFind`, `identifyIncoming`); o total conferido em
  `contracts.test.ts` sobe de 64 para 66.
- `startTorrent.body` ganha `imdbId` opcional.
- Migração nova com a coluna `identity` em `torrents` (MySQL e o derivado SQLite).
- A resposta do torrent não precisa expor `identity` para a tela funcionar; se expuser, só o nome resolvido
  (decisão do construtor).

## Testes que provam

- Leitura do id: código puro, endereço `pt`/`en`, com barra final, texto sem código.
- `find` com respostas gravadas do TMDB nas quatro formas (filme, série, episódio, vazio) e com TMDB fora.
- Entrega de torrent com `identity` de série: os 13 nomes do caso real saem como série 1409, temporada 1,
  episódios 1 a 13.
- `identify` no card: episódio vale sobre o nome do arquivo; o item volta com `existing` quando a série já
  está no catálogo; id desconhecido não regrava nada.
- Torrent com id que não resolve não inicia.
- Tela: o campo do card aplica e refaz o card; o campo do torrent mostra o nome antes do "Baixar".

## Ordem com outras frentes

A Entrada está sendo refeita em outra frente (`dev/ux-entrada-9f9d40`, mexe em `IncomingRow.svelte`). A
construção começa depois que ela entrar na main, e a parte da tela segue o desenho novo do card.

## Escolhas de quem desenhou (para o dono conferir)

- Com id forçado, a sugestão inteira vem do TMDB: `title` e `year` passam a ser o nome e o ano do título
  (série ou filme), não os do nome do arquivo. Sem isso, "Título novo" nasceria como "Pilot".
- Aplicar o id no card refaz o card inteiro, como quando a listagem chega: o que foi digitado e não
  classificado se perde. O campo do id é o primeiro passo de quem corrige, não o último.
- Id de filme num torrent vale para todos os vídeos dele (versões, extras).

## Fica com o construtor

- O texto exato dos rótulos e das mensagens, no tom da Entrada.
- Se o campo do card fica sempre visível ou atrás de um "Corrigir pelo IMDb" que o abre.
- Onde mora `find` no cliente e o formato interno de `identity`, desde que guarde o id do IMDb pedido.
- Atualizar `docs/features/torrent.md`, os documentos da API e das telas, os dublês do modo de simulação da
  web e o CHANGELOG.
