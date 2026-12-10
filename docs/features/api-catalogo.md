# API do catálogo

Títulos (formato, categorias, gêneros, tags e coleções), temporadas, episódios, TMDB, imagens, entrada de arquivos (pasta `importar/`, upload tus e [torrent](torrent.md); o contrato inteiro, com as demais frentes, tem 61 rotas) e atividade.
Contratos em `packages/shared` (`routes`, `UploadMetadataSchema`); desenho em `docs/design/2026-12-05-friend-cine-3-design.md`
(§6, §7.8, §9, §15); plano em `docs/planos/2026-12-05-api-catalogo.md`. A organização do catálogo (categorias, gêneros em árvore, tags, coleções aninhadas, parecidos): [desenho](../design/2026-12-07-organizacao-catalogo-design.md) e [plano](../planos/2026-12-07-organizacao-catalogo.md).

## Integração

O módulo não mexe em `app.ts`. Quem integra registra o plugin depois do `buildApp`:

```ts
import { catalogPlugin } from './catalog/plugin.js';

await app.register(catalogPlugin, {
  hooks: {
    beforeDeleteMedia: (t) => queue.cancelAndWait(t),     // sessão mídia
    onSourceCreated: (s) => queue.enqueueProbe(s.id),      // sessão mídia
    onPlayablesDeleted: (ids) => rooms.closeForPlayables(ids), // sessão sala
  },
  scanIntervalMs: 10_000, // varredura de DATA_DIR/importar; 0 desliga o intervalo (o scan inicial roda sempre)
});
```

| Gancho | Quando | Contrato |
|---|---|---|
| `beforeDeleteMedia({ playableIds, sourceIds })` | antes de apagar título/playable (`playableIds`) ou fonte e troca de original (`sourceIds`, `playableIds: []`) | async; cancelar os jobs e **esperar o processo terminar**, **sem apagar arquivos** (o catálogo ainda pode desistir com 409 depois do gancho; ele mesmo remove a mídia derivada após o commit). Se lançar, nada é apagado. |
| `onSourceCreated({ id, playableId, role, slot, reactivate? })` | depois do commit de classificar, upload custom e troca de original | síncrono; erro só gera aviso no log. Na troca, `reactivate` lista as posições geradas que ficaram `queued` e precisam de job. |
| `onPlayablesDeleted(ids)` | depois do commit de apagar título/playable | síncrono; erro só gera aviso no log. |

## Rotas

| Rota | Observações |
|---|---|
| `GET /api/v1/titles` | filtros `kind` (`movie`, `series` ou `other`), `category` (slug), `genre` (id; traz também os títulos dos gêneros filhos), `tag` (id), `collection` (id; traz também as descendentes), `person` (id nosso da pessoa; títulos em que ela tem qualquer crédito), `q` (sem acento e sem caixa), `year`; `sort` name/year/createdAt; `previewUrl` e pôster de reserva |
| `GET/POST/PATCH/DELETE /api/v1/titles/:id` | `kind` é o formato: `movie`, `series` ou `other` (só `series` tem temporadas; Anime é categoria). `posterPath`/`backdropPath` aceitam caminho do TMDB (`/abc.jpg`) ou `/images/tmdb/<tam>/<arq>`; trocar filme/outro ↔ série com vídeo ou temporada → 409. O título traz `categories`, `genres`, `tags` e `collections` (com `kind`, `role` e `position`); o detalhe traz também `collectionPaths` (ver "Catálogo organizado"). Dados do TMDB no título: `ageRating`/`ageRatingSource`, `voteAverage`, `voteCount`, `tagline`, `status`, `releaseDate`, `countries` (ver "Dados do TMDB, faixa e qualidade"); a lista traz `quality` e o detalhe `quality` e `audio`. O corpo do POST e do PATCH aceita `ageRating` (faixa escolhida à mão; `null` no PATCH a limpa) |
| `GET /api/v1/titles/:id/similar` | até 12 títulos parecidos (ver "Parecidos") |
| `GET /api/v1/titles/:id/seasons`, `GET /api/v1/seasons/:id/episodes`, `PATCH /api/v1/episodes/:id` | número de episódio repetido → 409. Cada temporada da lista traz `episodesWithFile`, calculado (não é coluna) numa consulta agrupada: quantos dos episódios dela têm playable com fonte `original`, a mesma regra do `episodeHasFile` da Entrada e do 409 do classify; a página da série e o editor abrem a primeira com arquivo |
| `GET /api/v1/people/:id` | pessoa do catálogo (`id`, `tmdbId`, `name`, `photoUrl`), para o cabeçalho do catálogo filtrado por ela. Sem pessoa → 404 |
| `POST /api/v1/titles/:id/tmdb-refresh` | relê o título no TMDB, sem cache, e grava só faixa automática, nota, frase, situação, estreia, países e idioma original, mais elenco, direção, criação e empresas; devolve o título. Exige o apelido. Sem título → 404; sem `tmdbId`/`tmdbKind` → 409; TMDB fora ou sem chave → 503 |
| `POST /api/v1/titles/:id/tmdb-sync` | traz do TMDB todas as temporadas e episódios da série (ver "Temporadas e episódios pelo TMDB"); pede sessão com `catalog.write`. Resposta `{ seasonsCreated, seasonsUpdated, episodesCreated, episodesUpdated }`. Título que não existe → 404; filme, outro formato ou série sem `tmdbId`/`tmdbKind = tv` → 409 "Este título não tem série do TMDB"; TMDB fora ou sem chave → 503; série que o TMDB não conhece mais → 404 "Não encontrado no TMDB" |
| `DELETE /api/v1/playables/:id`, `DELETE /api/v1/sources/:id` | ver "Apagar" |
| `GET /api/v1/playables/:id/next` | próximo episódio do mesmo título (temporada 0 só dentro dela, nunca pula; `ready` como o master), `{ next: null }` para filme ou último episódio; 404 `NOT_FOUND` ("Vídeo não encontrado") se o vídeo não existe |
| `GET /api/v1/tmdb/search`, `GET /api/v1/tmdb/:kind/:id`, `GET /api/v1/tmdb/find/:imdbId` | sem `TMDB_API_TOKEN` nem `TMDB_API_KEY` → 503 `TMDB_UNAVAILABLE` (modo manual). O detalhe traz `collection`, `suggested` (`categoryIds` e `genreIds` já traduzidos para o catálogo) e `keywords` (`tmdbId`, `name`, e `tagId`/`tagName` quando já ligada a uma tag). `find` aceita o id `tt…` ou o endereço da página do IMDb e devolve `{ imdbId, tmdb, season, episode, episodeName }`: o filme, a série ou, para um id de episódio, a série com temporada, número e nome do episódio; id que o TMDB não conhece dá 404 "O TMDB não conhece esse id" |
| `GET /images/*` | serve `DATA_DIR/images`; `tmdb/<tam>/<arq>` ausente é baixado do TMDB uma vez e guardado. Busca/sugestão: o cliente usa `/images/tmdb/w185<posterPath>` |
| `GET /api/v1/incoming`, `POST /api/v1/incoming/:id/classify`, `POST /api/v1/incoming/:id/identify`, `DELETE /api/v1/incoming/:id` | descartar apaga o arquivo (senão a varredura o traria de volta), em `importar/`, `incoming/`, `originals/` ou `torrents/`. `classify` aceita `subtitleFileIds` (legendas do torrent a ligar: omitido, as do par; `[]`, nenhuma; ver [torrent](torrent.md)). Cada item da listagem traz `existing`: `{ titleId, name, kind, episodeHasFile }` do título do acervo com o mesmo `tmdbId` e `tmdbKind` da sugestão (o de menor id), ou `null` sem TMDB ou sem par. `episodeHasFile` é verdadeiro quando a sugestão traz temporada e episódio e esse episódio já tem fonte original. Calculado a cada listagem, em lote (uma consulta de títulos e uma de episódios com arquivo por página), nunca gravado. Quando o arquivo veio de um torrent, traz também `torrent`: `{ id, name, subtitles }`, com `fileId`, `name`, `language`, `size`, `paired` e `usedIn` por legenda (nulo para arquivo que não veio de torrent; o caminho do servidor não sai). `identify` recebe `{ imdbId }`, resolve no TMDB e regrava a sugestão do item inteira (nome e ano do TMDB; com id de episódio, temporada e episódio dele; com id de série, temporada e episódio pelo nome do arquivo, pelo começo do nome e pela temporada escrita na pasta ou, sem ela, no nome do torrent; faixa como `Season 1-7` não decide) e devolve o item como na listagem; registra a atividade `update` |
| `GET /api/v1/disk` | `{ free, total, reserve, committed }` em bytes; ver a regra de disco em [torrent](torrent.md#regra-de-disco) |
| `GET /api/v1/torrents`, `POST /api/v1/torrents/magnet`, `POST /api/v1/torrents/file`, `POST /api/v1/torrents/:id/start`, `POST /api/v1/torrents/:id/:action` | torrent na Entrada (`action`: `pause`, `resume`, `cancel`, `dismiss`); sem `TRANSMISSION_URL` o `GET` responde `available: false`, `magnet`, `file` e `start` dão 503 `TORRENT_UNAVAILABLE`, `pause` e `resume` conferem antes o torrent e o estado (404, 409) e só então dão 503, e `cancel` e `dismiss` respondem 200 (tirar o torrent do motor é melhor esforço); `dismiss` de um torrent `failed` (ou `canceled` com pasta) também apaga `torrents/<id>/` e `torrents/<id>.torrent`; sem espaço, 507 `INSUFFICIENT_STORAGE`. Detalhes, estados e erros em [torrent](torrent.md) |
| `GET /api/v1/titles/:id/torrent-refs`, `POST /api/v1/torrent-refs/lookup`, `POST /api/v1/titles/:id/torrent-refs/link`, `PATCH /api/v1/titles/:id/torrent-refs/:refId`, `DELETE /api/v1/sources/:id/torrent-ref` | referência de torrent por arquivo de origem (de onde o original pode ser obtido de novo), todas com `torrent.manage`; ver [torrent](torrent.md#referência-de-torrent-por-arquivo-de-origem) |
| `GET /api/v1/loose-subtitles`, `DELETE /api/v1/loose-subtitles/:id`, `POST /api/v1/sources/:id/loose-subtitle` | legendas de torrent sem vídeo: listar, apagar e ligar a uma fonte (`{ looseId, language, label }`); a solta continua na lista depois de ligada |
| `/uploads` (tus 1.0) | sessão (o cookie) em **toda** requisição tus, com a permissão conferida pelos metadados (ver [área administrativa](admin-e-login.md)); limite 200 GiB; envio parado expira em 24 h; o cliente web manda `PATCH` de 50 MB (`chunkSize`), porque atrás de túnel ou proxy um pedido com o arquivo inteiro passa do limite de corpo (Cloudflare: 100 MB no plano grátis) e nunca chega ao servidor |
| `GET /api/v1/activity` | filtros `entity`, `entityId`, `actor` |

### Categorias, gêneros, tags e coleções

| Rota | Observações |
|---|---|
| `GET/POST /api/v1/categories`, `PATCH/DELETE /api/v1/categories/:id` | corpo `{ names, position? }`; apagar tira a categoria dos títulos e solta os gêneros presos a ela; a lista é renumerada |
| `GET/POST /api/v1/genres`, `PATCH/DELETE /api/v1/genres/:id` | `GET` devolve a árvore achatada (`parentId`, `categoryId`, `tmdbGenreId`, `count`), filtro `q`; corpo `{ names, parentId?, categoryId? }`; pôr o gênero dentro dele mesmo ou de um descendente → 409; apagar solta os filhos para a raiz e tira o gênero dos títulos |
| `GET /api/v1/tags`, `PATCH/DELETE /api/v1/tags/:id` | filtro `q`; cada tag traz `names`, `tmdbKeywordIds` (várias palavras-chave do TMDB) e `count`; `PATCH { names }` substitui todos os nomes; apagar tira a tag dos títulos. Não há `POST`: a tag nasce ao salvar um título |
| `GET /api/v1/collections` | filtros `q` (nome em qualquer idioma), `kind`, `root=1` (só as que não estão dentro de nenhuma), paginação; `count` é o número de títulos da coleção e de todas as descendentes, sem repetir (o mesmo na lista, no detalhe e nas filhas do detalhe) |
| `POST /api/v1/collections`, `PATCH/DELETE /api/v1/collections/:id`, `GET /api/v1/collections/:id` | ver "Coleções aninhadas" |
| `POST /api/v1/collections/tmdb-fill` | percorre os filmes com `tmdbId`, cria as coleções do TMDB e põe os títulos nelas (respeita as recusas); devolve `added` e as coleções tocadas |

`names` é um objeto por idioma (`{ "pt-BR": "Ação", "en": "Action" }`, ao menos um); `PATCH` troca o objeto inteiro e nome repetido no mesmo idioma (sem acento e sem caixa) → 409. O nome mostrado (`name`) é o pt-BR, senão o en, senão o primeiro. Categoria, gênero e tag aceitam até 100 caracteres por nome; coleção, até 255.

**Classificar na Entrada com TMDB.** Ao classificar um arquivo em um título que tem vínculo com o TMDB, novo ou já no acervo, o servidor completa o título em segundo plano, sem atrasar a resposta e sem fazê-la falhar se o TMDB estiver fora do ar (a falha vira aviso no log). Com os detalhes do TMDB (do cache), preenche só o que está vazio: sinopse, nome original, fundo, duração, tags a partir das palavras-chave e a coleção do filme, respeitando a coleção que o título recusou. O que a pessoa mandou no classify, ou já escreveu no título, nunca é sobrescrito. Em seguida o refresh traz faixa etária, nota, trailer, logo, elenco e empresas (título novo ou ainda sem elenco). Título sem `tmdbId` não é tocado. O `POST /titles` e o PATCH que liga ou troca o TMDB de uma série também disparam o `syncSeasons` em segundo plano, e `insertTitle` grava `tags` e `collections` do corpo pelo mesmo caminho do PATCH.

Ao criar ou salvar um título, os campos de classificação aceitam:

| Campo | Formas aceitas |
|---|---|
| `categories` | ids; id inexistente → 404 |
| `genres` | ids ou `{ name }` (nome novo cria o gênero em pt-BR) |
| `tags` | `{ id }`, `{ name }` (acha a tag pelo nome em qualquer idioma, senão cria em pt-BR) ou `{ tmdbKeywordId, name }` (usa a tag já ligada àquela palavra-chave, senão acha ou cria pelo nome em `en` e liga a palavra-chave) |
| `collections` | `{ id, role? }`, `{ name, kind? }` (cria ao salvar, com a imagem do título; se o nome pt-BR já existe, usa a existente) ou `{ tmdbId, name, posterPath, backdropPath }` (coleção do TMDB) |

Tirar a última tag de um título não a apaga: ela fica, com os nomes e as palavras-chave, e continua em `GET /tags` com `count: 0`; só some das sugestões das telas (filtro do catálogo e editor oferecem as tags com título). Quem apaga tag é o dono, por `DELETE /api/v1/tags/:id`.

Toda rota pede sessão (as que mudam estado, também a permissão delas); a que muda estado grava `activity` na mesma transação, com a conta de quem fez.

## Catálogo organizado

Cada título tem um **formato** (`kind`: `movie`, `series`, `other`) e se organiza em quatro eixos, todos com nomes por idioma:

| Eixo | Forma | Observações |
|---|---|---|
| Categoria | lista plana, em ordem (`position`) | semente: Anime, Documentário, Infantil, Reality, Talk show, Novela e Stand-up |
| Gênero | árvore (`parentId`); pode ficar preso a uma categoria (`categoryId`) | filtrar por um gênero traz os dos filhos; `tmdbGenreId` liga ao gênero do TMDB |
| Tag | solta, com nomes por idioma e várias palavras-chave do TMDB (`tmdbKeywordIds`) | digitar o nome em outro idioma cai na mesma tag |
| Coleção | árvore (uma coleção contém títulos e coleções filhas, e pode ter vários pais) | ver abaixo |

O TMDB sugere categorias e gêneros (`suggested` em `tmdbDetails`): "Action & Adventure" vira Ação e Aventura, `Kids` vira a categoria Infantil, `Documentary` vira Documentário. A migração `0004` leva os dados que já existiam para este modelo e grava a semente.

### Coleções aninhadas

- `kind`: `universe`, `franchise`, `saga`, `theme`, `studio` (decide o visual da página). `PATCH { kind }` troca.
- Cada item da coleção é um título ou uma coleção filha, com `role` (`main`, `prequel`, `sequel`, `spinoff`, `special`, `crossover`, `related`) e `position`. `PATCH { items: [{ titleId } | { collectionId }, { role? }] }` **substitui** os itens, na ordem; item repetido → 400, inexistente → 404.
- Pôr uma coleção dentro dela mesma ou de uma neta fecha um ciclo: 409, e nada é gravado.
- `GET /collections/:id` devolve a coleção, os `parents` e os `items` em ordem (`type: 'title'` ou `'collection'`). `posterFromTitleId` e `backdropFromTitleId` copiam a imagem de um título da coleção (ou de uma coleção de dentro dela).
- Apagar a coleção solta as filhas (sem outro pai, aparecem como raiz) e fecha o buraco na ordem dos pais; os títulos ficam.
- `collectionPaths` no detalhe do título dá os caminhos da raiz até cada coleção direta (a trilha "Marvel › Homem-Aranha"); no máximo 20 caminhos de 10 níveis, o resto é cortado.
- Título que sai de uma coleção do TMDB vira recusa, e o `tmdb-fill` não o põe de volta.

### Parecidos

`GET /titles/:id/similar` pontua cada outro título: categoria em comum vale 1 ponto, gênero em comum 1, tag em comum 2 (por item em comum). Ordem: mais pontos, depois ano mais próximo, depois nome. Sem nenhum ponto, devolve os mais novos do mesmo formato. Máximo de 12. Só os títulos de **franquia** e **saga** do título (e das franquias e sagas irmãs sob o mesmo pai, com as descendentes delas) ficam de fora; universo, tema e estúdio não excluem ninguém. A conta é feita em memória sobre o catálogo inteiro (atalho assumido, ver Pendências).

## Temporadas e episódios pelo TMDB

`syncSeasons` (`apps/api/src/catalog/tmdb-sync.ts`) é a regra por trás de `POST /api/v1/titles/:id/tmdb-sync`; a rota nasce no mesmo arquivo (`tmdbSyncRoutes`, registrada em `plugin.ts` ao lado de `tmdbRoutes`).

- **Leitura antes da transação.** Lê `tvSeasons` e cada `season` (pt-BR); o TMDB fora (503) deixa o banco intacto. A temporada 0 (especiais) só é lida e gravada se já existir no título. Nome ou sinopse vazios em pt-BR (da temporada ou de algum episódio) fazem uma chamada `season(…, 'en-US')` por temporada, e o vazio cai para o inglês.
- **Uma transação enxuta.** Por temporada: cria a que falta e regrava nome, sinopse e pôster; lê os episódios existentes com os valores atuais (`findMany`), cria os novos (`createMany`, 500 por lote) e regrava nome, sinopse, imagem (`still`) e data (`airDate`, `AAAA-MM-DD`) dos existentes (`update`) **só da linha cujo valor muda** (num banco em outra máquina cada comando paga uma ida e volta; regravar 1000 episódios iguais custava ~3 comandos por linha dentro do teto de 15 s da transação). **O TMDB troca o que foi escrito à mão** quando tem valor; nome ou sinopse que o TMDB não tem (nem em en-US) **não apagam** o texto que já existe (só a linha nova nasce com `null`). Imagem e data seguem sempre o TMDB. Nunca apaga temporada nem episódio, e o arquivo (`playable`) do episódio fica onde está. "Atualizado" (`seasonsUpdated`, `episodesUpdated`) conta só a linha que já existia **e mudou** (a comparação já considera o que o TMDB não tem: texto ausente não conta como mudança); a segunda sincronização com os mesmos dados do TMDB devolve as quatro contagens em zero e não toca o `updatedAt` de ninguém.
- **Casos de borda.** Temporada que o TMDB lista mas responde 404 é pulada (nada gravado nela). `tvSeasons` vazio, ou sem nada lido, devolve quatro zeros e **não** grava atividade. Caminho de imagem fora do formato vira `null` só naquela imagem. Imagens usam `tmdb/w500/<arq>`.
- **Atividade.** Uma por sincronização em que algo foi criado ou mudou (alguma das quatro contagens maior que zero): `entity: 'title'`, `action: 'update'`, `after` com as contagens, resumo "Temporadas e episódios atualizados pelo TMDB". Sem novidade no TMDB, nenhuma atividade.
- **Concorrência.** Guarda em memória por título: se já há sincronização rodando, a chamada recebe a mesma promessa (um único conjunto de leituras ao TMDB); a guarda é liberada ao terminar, com sucesso ou erro. Conflito de unicidade (`P2002`) ou deadlock (`P2034`) na transação: repete até 2 vezes (3 tentativas), com espera de 50 ms × número da tentativa antes de cada repetição (o tempo de o vencedor commitar; no MariaDB uma repetição imediata ainda tira o retrato antes do commit dele e cai no mesmo erro); persistindo, 409 "tente de novo", nunca 500. A regra é o `retryOnConflict` de `conflict.ts`, o mesmo do classify. A guarda é por processo (serve enquanto a API é um processo só).
- **No classify.** Depois de gravar (e de chamar `onSourceCreated`), `POST /api/v1/incoming/:id/classify` dispara `syncSeasons` do título do episódio **sem esperar**: só quando o título é `series` com `tmdbKind = tv` e `tmdbId`, e o TMDB está configurado. Filme, título sem TMDB ou sem chave não disparam nada. A resposta do classify não depende do TMDB: se a sincronização falhar, o classify continua 200 e o erro vira aviso no log ("Sincronização com o TMDB falhou depois do classify"). Os classify que chegam enquanto a sincronização do título ainda roda dividem a mesma (a guarda acima); depois que ela termina, o próximo classify dispara outra. Falha ao ler o título depois do commit também só vira aviso. Série nova escolhida do TMDB já nasce com todas as temporadas.

```mermaid
sequenceDiagram
  participant E as editor / classify
  participant S as syncSeasons
  participant T as TMDB
  participant B as banco
  E->>S: título, conta
  S->>B: título é série com tmdbId? (404 / 409)
  S->>T: tvSeasons, depois season por temporada (en-US só para o vazio)
  S->>B: transação: temporadas, episódios (createMany + update), atividade
  S-->>E: quatro contagens
```

## Dados do TMDB, faixa e qualidade

`details` (`apps/api/src/tmdb/client.ts`) pede `keywords,release_dates,credits,videos,images` (filme) ou `keywords,content_ratings,aggregate_credits,videos,images` (série), com `include_video_language=pt,en` e `include_image_language=pt,en,null` (o pedido é em `pt-BR`, que sozinho filtraria vídeos e logos) e devolve também `ageRating`, `voteAverage`, `voteCount`, `tagline`, `status` (cru), `releaseDate` (AAAA-MM-DD) e `countries` (de `origin_country`, ou dos países de produção). Sem nenhum voto, nota e contagem vêm nulas. `details(kind, id, { fresh: true })` lê sem o cache de 24 h.

**Faixa indicativa.** Brasil primeiro; sem ele, a dos EUA convertida. No filme, de `release_dates` olha-se cada lançamento do país, o cinema (tipo 3) antes dos outros, e vale o primeiro `certification` dentro de `L`, `10`, `12`, `14`, `16`, `18`; na série, o `rating` do país. Valor fora da lista é ignorado e passa ao próximo; sem nada, a faixa é nula.

| EUA (filme) | G | PG | PG-13 | R | NC-17 |
|---|---|---|---|---|---|
| Brasil | L | 10 | 12 | 16 | 18 |

| EUA (série) | TV-Y, TV-G | TV-Y7, TV-PG | TV-14 | TV-MA |
|---|---|---|---|---|
| Brasil | L | 10 | 14 | 18 |

Em `titles` a automática (`age_rating`, `age_rating_source` = `br` ou `us`) e a escolhida à mão (`age_rating_manual`) ficam em colunas separadas (migração `0005_dados_tmdb`). O contrato expõe a que vale: `ageRating` = manual, senão a automática; `ageRatingSource` = `manual`, `br`, `us` ou nulo. `countries` é texto com os códigos separados por vírgula e sai como lista. Limpar a manual (`ageRating: null` no PATCH) devolve a automática na hora, sem pedido ao TMDB.

**Atualizar** (`refreshTitleTmdb`, `tmdb-refresh.ts`) grava só as colunas automáticas e a atividade "atualizado pelo TMDB", e só se algo mudou. Nome, sinopse, imagens, gêneros e a faixa manual nunca são tocados. Título novo com `tmdbId` (POST /titles e classify de arquivo da Entrada) e o PATCH que troca o `tmdbId` (ou o `tmdbKind` com o mesmo `tmdbId`) disparam o refresh em segundo plano, lendo do cache; falha vira aviso no log. O PATCH com `tmdbId: null`, ou que religa o título a outro vínculo (outro `tmdbId`, ou o mesmo com outro `tmdbKind`), zera na mesma transação as colunas automáticas (faixa e origem, nota, votos, frase, situação, estreia, países, idioma original, trailer, logo) e apaga créditos e empresas, antes do refresh em segundo plano que repõe os novos; a faixa manual fica. A gravação do refresh só vale se o vínculo (`tmdbId` e `tmdbKind`) ainda for o lido antes da chamada ao TMDB; se mudou no meio, descarta sem gravar nem registrar atividade e devolve o título atual. O idioma original (`original_language`, código do TMDB) fica só no banco, fora do contrato.

**Elenco, direção, criação e empresas.** `details` devolve também `cast`, `directors`, `creators`, `studios` e `networks`, campos internos que a rota `GET /tmdb/:kind/:id` não envia (o zod da resposta os descarta). `cast`: os 20 primeiros pela `order` do TMDB; no filme vem de `credits.cast` (`character`), na série de `aggregate_credits.cast`, com o personagem do papel de mais episódios (`roles[].episode_count`). `directors`: `credits.crew` com `job` igual a `Director` (filme); `creators`: `created_by` (série). `studios`: `production_companies` nos dois; `networks`: `networks`, só na série. Item sem id inteiro ou sem nome cai e o mesmo id não se repete.

Migração `0007_pessoas_empresas` (escrita à mão, nas duas pastas): `people` (`tmdb_person_id` único, nome, `photo_path`), `title_credits` (título, pessoa, `role` = `cast`, `director` ou `creator` com CHECK, `character`, `position`; único em título, pessoa e papel; índice em pessoa), `companies` (`tmdb_company_id` único, nome, `logo_path`) e `title_companies` (título, empresa, `kind` = `studio` ou `network` com CHECK, `position`; único em título, empresa e tipo). Apagar o título, a pessoa ou a empresa apaga as ligações. Foto e logo guardam o caminho relativo como o pôster, no tamanho `w185` (`tmdb/w185/abc.jpg`, que a rota `/images` aceita); caminho fora do padrão vira "sem imagem". A pessoa que fica sem crédito continua no banco.

O refresh monta o plano (`planLinks`, `pessoas.ts`), e se os campos do título e as ligações já estão iguais ao TMDB (ordem, personagem, nome e imagem incluídos) não grava nada. Senão acha ou cria cada pessoa e empresa pelo id do TMDB **fora da transação**, atualizando nome e imagem se mudaram (a criação que perde a corrida do único relê a do outro pedido, então dois refresh juntos não duplicam), e na transação troca os créditos e as empresas do título pelos lidos. A atividade só é registrada quando mudou algum campo do título; créditos e empresas não entram no antes e depois. Dois refresh do mesmo título ao mesmo tempo repetem até 3 vezes e, se ainda colidirem, dão 409. Como as demais gravações do refresh, só valem se o vínculo ainda for o lido. O PATCH com `tmdbId: null` também apaga os créditos e as empresas do título.

O detalhe do título (`GET /titles/:id`) traz `credits` (`directors` e `creators` na ordem gravada, `cast` pela `position`, cada um com `character`) e `companies` (`studios`, `networks`); sem vínculo, tudo vazio. A cópia de banco (`TABELAS_EM_ORDEM`) conhece as quatro tabelas novas.

**Trailer e logo.** `details` devolve também `trailerKey` e `logoPath`, campos internos que a rota `GET /tmdb/:kind/:id` não envia. O trailer é entre os vídeos `site = YouTube` e `type = Trailer` (teaser não vale); português antes de inglês, depois oficial antes de não oficial, depois o mais recente por `published_at`; a chave só vale se casar `^[A-Za-z0-9_-]{6,20}$`, pois vai para uma URL. Sem trailer, `null`. O logo é entre `images.logos`: `pt`, depois `en`, depois sem idioma; no idioma, a maior `vote_average`; só caminhos `/nome.png` (a rota `/images` não aceita svg). Migração `0008_trailer_logo` (escrita à mão, nas duas pastas): `titles.trailer_key` (`VARCHAR(32)`) e `titles.logo_path` (`TEXT`), nulas nos títulos que já existem. O refresh grava os dois (o logo como o pôster, `tmdb/w500/abc.png`, baixado sob demanda por `/images`; caminho fora do padrão vira nulo) e eles entram na comparação de "algo mudou"; desvincular do TMDB os zera. O título (`Title`) expõe `trailerKey` e `logoUrl` (`/images/tmdb/w500/abc.png`).

**Qualidade** (`quality`, calculada na leitura, `quality.ts`): a melhor versão `ready` entre os vídeos do título. Slot que não é `original` vale por ele (`2160p` aparece como `4K`). A `original` vale pela altura equivalente, o maior entre a altura e a largura × 9 / 16 (1920×800 é 1080p), na faixa padrão mais alta que ela alcança com 5% de folga (`4K`, 1440, 1080, 720, 480, 360; abaixo disso, `<altura>p`); as dimensões são as da versão, ou da fonte. Sem versão pronta, nula. A lista calcula todos os títulos da página em uma consulta.

**Áudio** (`audio`, só no detalhe): sobre faixas `ready` e ligadas das fontes do título. `dubbed`: existe faixa em português e o idioma original do título (do TMDB) não é o português; sem idioma original gravado, vale a marca `isOriginal = 0` da faixa; `subtitled`: legenda em português que não é forçada; `surround`: faixa com 6 canais ou mais. Cada badge é uma consulta existencial (não traz as faixas da série). Em `qualityByTitle` a consulta carrega uma linha por versão pronta de cada episódio (atalho anotado no código).

## Fluxos

```mermaid
sequenceDiagram
  participant P as importar/ ou tus
  participant E as incoming_files
  participant C as classify
  participant O as originals/<p>/<s>.<ext>
  P->>E: arquivo estável (2 passadas) ou upload concluído
  C->>E: lê a linha
  C->>O: transação: título/temporada/episódio/playable, fonte original, 5 versões (original queued), rename por último
  C-->>C: onSourceCreated (após commit)
```

**Apagar** (título, playable, fonte custom): `beforeDeleteMedia` → transação que relê o estado (mudou durante a espera → 409;
sumiu → 404), devolve cada arquivo de fonte para `incoming_files` com o mesmo `path` (padrão `deleteOriginals=false`;
`deleteSource` sempre), apaga as linhas e grava a atividade → remove `media/<playable>` (ou `media/<p>/<s>`) e, com
`deleteOriginals=true`, os arquivos das fontes → `onPlayablesDeleted`.

**Troca de original** (tus com `replaceOriginal=true`): `beforeDeleteMedia({ sourceIds: [antiga] })` → transação: guarda as
posições ativas ligadas à antiga, devolve o arquivo antigo para a entrada, apaga a fonte (o gatilho desliga as versões), insere
a nova e põe `original` + as posições guardadas em `queued` → remove `media/<p>/<antiga>` → `onSourceCreated`.

**Upload custom** (tus com `slot`): posição já ocupada por custom, ou ativa com versão gerada (desative antes) → 409 na criação. No fim, se o estado mudou (playable sumiu, posição
ocupada), o arquivo vira item de entrada em vez de se perder.

## Decisões

- Caminhos no banco são relativos com `/`: fontes e entrada a `DATA_DIR`, imagens a `DATA_DIR/images`. Todo caminho vindo de
  entrada ou do banco que é escrito, movido ou apagado passa por `resolveInside` (recusa `..`, absoluto e a própria base);
  `/images/*` tem checagem equivalente própria. A atividade não grava caminhos de disco.
- O banco é o Prisma sobre MariaDB/MySQL ou SQLite (`DB_DRIVER`; ver README). O banco antigo (`friend-cine.db`) reaproveitava ids apagados; os de hoje não se repetem, mas arquivos daquela época podem
  estar no disco, então o destino `originals/<p>/<s>.<ext>` ganha `-2`, `-3`… se já existir (um arquivo devolvido à entrada também pode estar lá).
- Cache do TMDB em memória (24 h, 500 entradas); imagens em disco. A leitura de temporadas (`tvSeasons`, `season`) do cliente não usa o cache.
- Episódio repetido na temporada e caminho repetido na entrada viram 409 nos dois bancos, vindo do erro `P2002` do Prisma (a varredura da pasta engole o `P2002` do caminho repetido).
- Classificar dois arquivos ao mesmo tempo na mesma temporada nova: no MariaDB o segundo esbarra na unicidade da temporada
  (`P2002`) ou num deadlock (`P2034`); a transação inteira é repetida até 2 vezes, com espera curta entre as tentativas
  (`retryOnConflict`; já enxerga a temporada criada) e, se falhar de novo, vira 409 "tente de novo". O mesmo vale quando o
  classify começa no meio da sincronização do título. O descarte converte `P2034` no mesmo 409.
- Nome e nome original do título vão até 255 caracteres e cada nome de categoria, gênero ou tag até 100 (schemas do `packages/shared`): acima disso, 400
  nos dois bancos, em vez de 500 no MariaDB.

## Testes

`apps/api/test/catalog/`: `titles`, `categorias-generos`, `tags`, `tags-colecoes-banco`, `collections`, `colecoes-aninhadas`, `similar`, `activity`, `paths`, `delete`, `tmdb`, `tmdb-dados` (leitura da faixa, refresh, qualidade e áudio), `tmdb-sync`, `images`, `scanner`, `incoming`, `uploads`
(tus falado de verdade num servidor em porta aleatória). Rodam em SQLite; `npm run test:mysql` repete a suíte da API no MariaDB.

## Pendências

- Ciclo de vida do que o sync cria: não há rota para apagar temporada nem episódio. Um `tmdbId` errado (pode vir da sugestão aceita em lote) enche a série de temporadas e episódios, e corrigir o `tmdbId` e sincronizar de novo não tira o que sobrou (o sync nunca apaga). Ter temporada também trava a troca de formato (`updateTitle` recusa trocar entre filme/outro e série com vídeos ou temporadas, em `titles.ts`). Recuperação que existe hoje: apagar o título sem apagar as originais (`deleteOriginals=false`, o padrão) devolve os arquivos à Entrada (`delete.ts`, `giveBack`) para classificar de novo num título certo. Falta uma rota de apagar temporada/episódio sem arquivo.
- `DATA_DIR/importar` em outro disco (junção) faz o classify responder 409 (`EXDEV`); mover entre discos não é feito.
- No Linux/macOS não há trava obrigatória de arquivo: só a estabilidade do tamanho entre duas passadas protege cópia em andamento.
- Parser: `Show S2 - 2019` vira episódio 2019 (com a coordenação).
- Se o registro do fim de um upload tus falhar (raro: o próprio desvio para a entrada falhou), `incoming/<id>` fica sem linha
  e a expiração do tus não o limpa (upload completo). Falta registrar na inicialização os arquivos de `incoming/` sem linha.
- `getSimilar` lê o catálogo inteiro em memória; `listTags`, `listCollections` e `fillCollectionsFromTmdb` também leem tudo (atalhos marcados no código): trocar por SQL agregado se passar de alguns milhares.
- `listTitles` faz uma consulta e dois `stat` por título (até 200 por página); trocar por uma consulta com `ROW_NUMBER()`
  se pesar.
- A mídia aceita `sources.path` absoluto; `returnSourceToIncoming` só devolve caminhos relativos a `DATA_DIR`. Importa só se a
  migração do legado gravar caminho absoluto.
