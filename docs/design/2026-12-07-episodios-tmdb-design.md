# Temporadas e episódios pelo TMDB

Desenho curto. Pedido do dono em 2026-12-07, vindo da sessão da organização do catálogo: "a consulta na hora
de editar o catalogo busca so para o titulo, no caso, cada episodio acho que tem como consultar no TMDB tb
para trazer informações dele".

## Intenção

A página de uma série deve se parecer com a de um streaming: cada episódio com nome, sinopse, imagem e data,
e a temporada inteira visível, inclusive o que ainda não tem arquivo ou ainda não estreou. Hoje só o título
vem do TMDB; os episódios ficam vazios (só a miniatura e a prévia tiradas do vídeo).

## Decisões do dono (2026-12-07, ao pé da letra)

- O que já foi escrito à mão: "Trocar tudo pelo TMDB".
- Episódio novo pela Entrada: "sim, ao classificar, e priorizar o do tmdb, mais correto, e para series que
  ainda não possuem episodios completos ou ainda estão lançando meio que gerar ja as previas ou aguardando
  lançamento tal data essas infos aproximam do que eu espero".
- Envio: "quando faço oupload de detecta que já é algo que eu tenha, um titulo, ou episodio já associar ali
  na classificação ajuda bastante".

## O que já existe (conferido em 27a6e62)

- `seasons` tem `name`, `overview`, `poster_path`; `episodes` tem `name`, `overview`, `still_path`,
  `air_date` (`apps/api/prisma/schema.prisma`). Não precisa de migração.
- Episódio sem arquivo já é possível: `listEpisodes` devolve `playableId: null`
  (`apps/api/src/catalog/titles.ts:297-320`), e o classify reaproveita episódio que já existe sem playable.
- `EpisodeListItem` já traz `name`, `overview`, `stillUrl`, `airDate` (`packages/shared`).
- O cliente TMDB (`apps/api/src/tmdb/client.ts`) tem `search` e `details`, com idioma pt-BR; imagens do TMDB
  ficam gravadas como `tmdb/<tamanho>/<arquivo>` e servidas pelo proxy de imagens.
- A Entrada já sugere título, ano, temporada, episódio e o resultado do TMDB de cada arquivo
  (`IncomingFile.suggestion`), mas `matchExisting` (`apps/web/src/lib/entrada/incoming-view.ts:64`) só casa
  título pelo nome. O servidor já põe o episódio na série com o mesmo TMDB (commit 2e03cc8).

## Abordagens

1. **Sincronizar a série inteira no servidor (escolhida).** Uma função busca no TMDB todas as temporadas do
   título e grava temporadas e episódios, criando os que faltam como episódios sem arquivo. Roda pelo botão
   do editor e sozinha depois de classificar. Uma regra só, no lugar certo, e serve para os dois gatilhos.
2. Preencher no navegador, como o editar faz com o título: o editor buscaria e mandaria um PATCH por
   episódio. Não serve para o gatilho do classify (não tem tela aberta) e são centenas de pedidos num anime.
3. Buscar só o episódio classificado: não cria os que faltam nem os que vão estrear, que o dono pediu.

## Desenho

### API

- `TmdbClient.season(tvId, number)`: `/tv/{id}/season/{n}` em pt-BR; devolve nome, sinopse e pôster da
  temporada e, por episódio, número, nome, sinopse, `still_path` e `air_date`.
- `syncSeasons(titleId, actor)`: só para título `series` com `tmdbKind = 'tv'`. Lê em `details` a lista de
  temporadas e, para cada uma, chama `season`. Em uma transação:
  - temporada: cria se falta e regrava nome, sinopse e pôster;
  - episódio: cria se falta (sem arquivo) e regrava nome, sinopse, imagem e data, mesmo o que foi editado à
    mão (decisão do dono);
  - episódio ou temporada que existe aqui e não no TMDB fica como está; nunca apaga (pode ter arquivo);
  - uma linha de atividade: "Temporadas e episódios atualizados pelo TMDB".
- Rota nova `POST /api/v1/titles/:id/tmdb-sync`, com ator obrigatório; 409 se o título não tem TMDB de série;
  503 se o TMDB está fora. Devolve quantas temporadas e episódios foram criados e atualizados.
- Depois de um classify que põe episódio numa série com TMDB: chama `syncSeasons` depois do commit, sem
  segurar a resposta; falha só vai para o log (o episódio já entrou, e o botão completa depois).
- Classify de série nova escolhida do TMDB faz o mesmo, e a série já nasce com todas as temporadas.

### Telas

- Editar: botão "Atualizar temporadas e episódios pelo TMDB" na série com TMDB, com o aviso de que troca o
  que foi escrito à mão, e o resultado em texto ("12 episódios atualizados, 3 novos").
- Página da série: episódio sem arquivo aparece na lista com a imagem e o texto do TMDB, sem tocar e sem
  "Assistir junto":
  - com data futura: "Estreia em 12 de janeiro";
  - com data passada ou sem data: "Ainda não está no acervo".
  A sessão da organização está trocando essa lista por cards em grade; esta parte entra depois dela, sobre
  os cards.
- Entrada:
  - `matchExisting` casa primeiro pelo TMDB da sugestão (`tmdbId` e `tmdbKind` iguais a um título do acervo),
    e só depois pelo nome; a linha já vem como "Título existente", com temporada e episódio da sugestão;
  - se esse episódio já tem arquivo, a linha avisa antes de enviar ("Esse episódio já tem arquivo"), em vez
    de esperar o 409.

## Como ficou (ajustes ao implementar)

O que mudou no caminho, sem trocar o que foi decidido acima:

- A lista de temporadas vem de `TmdbClient.tvSeasons(tvId)` (`/tv/{id}`; o `details` não devolve `seasons`) e cada
  temporada de `season(tvId, número, idioma?)`. As duas leituras não usam o cache de 24 h, para a temporada nova de
  série em lançamento aparecer no mesmo dia.
- `syncSeasons(db, tmdb, titleId, actor)` e a rota moram em `apps/api/src/catalog/tmdb-sync.ts`.
- 404 do TMDB numa temporada listada a pula; 404 em `/tv/{id}` vira 404 da rota.
- Guarda por título: chamadas que se sobrepõem dividem a mesma sincronização (um processo só).
- Conflito `P2002`/`P2034` repete até 2 vezes, com espera curta antes de cada repetição, e só depois dá 409 (o mesmo
  vale no classify, por um helper só em `conflict.ts`).
- O TMDB sem nome ou sinopse (nem em en-US) não apaga o texto local; imagem e data seguem o TMDB.
- Só regrava o que muda, e "atualizado" conta o que mudou; a atividade só é gravada quando algo foi criado ou mudou.
- A temporada 0 entra se já existe aqui (na prática nasce do classify de um arquivo especial).
- Telas: botão "Atualizar pelo TMDB" na seção "Temporadas e episódios do TMDB" (aparece mesmo sem temporadas),
  resultado "N episódios atualizados, M novos", data com ano ("Estreia em 12 de janeiro de 2027"); a página da série
  e o editor abrem a primeira temporada com arquivo (a listagem traz `episodesWithFile`, calculado, sem coluna nova).
- Entrada: `existing` é calculado em lote pela listagem; `matchExisting`, hoje em
  `apps/web/src/lib/entrada/incoming-view.ts`, casa primeiro por ele; o aviso "Esse episódio já tem arquivo; troque
  a original pelo editor." aparece desde o carregamento.
- Medidas no MariaDB 12.2.2 local: 1000 episódios novos, transação de ~0,2 s; regravar 1000 já existentes, antes de
  só regravar o que muda, ~1,6 a 2,9 s e ~3 comandos por linha.

## Fora deste trabalho (backlog)

- Atualização periódica de séries em lançamento (hoje: a cada classify e pelo botão).
- Duração por episódio: a página usa a duração real do vídeo quando há arquivo; o TMDB não entra nisso.
- Anime em temporadas absolutas (numeração contínua) que não bate com as temporadas do TMDB.

## Escolhas minhas (o dono pode trocar)

- Nome e sinopse vazios em pt-BR caem para o inglês do TMDB (uma segunda chamada só quando falta), para não
  deixar episódio sem nome.
- Temporada 0 (especiais) só entra se já houver arquivo nela; senão poluiria a lista.
- O classify não espera o TMDB: a resposta continua rápida e o episódio aparece completo segundos depois.
