# Organização do catálogo (formato, categorias, gêneros, tags e coleções aninhadas)

Desenho de 2026-12-07. Caminho escolhido pelo dono: **B, eixos explícitos**. Continua e amplia
`2026-12-06-tags-colecoes-design.md`. O que está escrito aqui prevalece onde os dois divergem.

## Intenção

O catálogo deve se organizar como nos grandes streamings (Netflix, Prime, Disney+, Crunchyroll) e
servir para qualquer coisa desse universo: filmes, séries, animes, programas e o que ainda vier.
O dono não sabe o que o catálogo vai ter. Por isso o modelo copia a organização que os grandes já
testaram em vez de tentar prever.

O que o dono disse, ao pé da letra (2026-12-07):

- "temos que ser o mais amplo possivel da forma que vamos organizar e associar de forma que funcione
  para tudo que se propoem e pode vir a ter"
- "usamos os grandes streamings para pensar em como se fossemos organizar o catalogo de filmes,
  series, animes, programas e etc"
- sobre os dois episódios de Cyberpunk na Entrada: "é uma serie, mas tb é um anime então já nem sei
  como seria para classificar correto"
- sobre as tags em inglês: "futuramente vou dar um jeito de ter multilingual então vai ter sim tag
  em ingles tb, e provavelmente vou ver uma forma de tradução com base no idioma de quem ta
  visitando ou original"
- "nao esqueça de usar as skills impecable e front-design para as telas"

## O que existe hoje (lido em 2026-12-07, banco real `fcine` só em leitura)

- 8 títulos: 6 filmes e 2 séries. **Nenhum título está como `anime`.** "Cyberpunk: Mercenários" é
  anime, mas está gravado como `series` e aparece duas vezes (ids 7 e 8; é a duplicação que a sessão
  principal corrigiu na Entrada, e os dados já gravados não mudaram).
- `TitleKind = movie | series | anime | other`. A Entrada mostra quatro botões excludentes, e a API
  trata `anime` como episódico (`apps/api/src/catalog/incoming.ts:103`, `titles.ts:215`). Um filme
  de anime classificado como Anime ganharia temporadas.
- Gêneros: texto solto em `title_genres.name`. A lista mistura os gêneros de filme do TMDB em
  português ("Aventura", "Ação") com os de TV em inglês ("Action & Adventure", "Sci-Fi & Fantasy").
  O cliente do TMDB devolve só o nome, sem o id (`apps/api/src/tmdb/client.ts:130`), e não traz
  `original_language`.
- Tags: 40 em uso, todas palavras-chave do TMDB em inglês ("dystopia", "sequel", "admiring"). A
  Entrada não grava tags, então elas vieram do aceite de um clique no editar.
- Coleções planas: Jogos Vorazes (TMDB 131635, 5 títulos, com o prelúdio posto à mão) e Homem-Aranha
  (TMDB 531241, 1 título). No editar, o campo de coleções tem `allowCreate={false}`, e o texto de
  ajuda manda criar pela página Coleções (`apps/web/src/lib/editor/MetadataForm.svelte:285`).

## Objetivos

1. **Formato** separado de **categoria**: Cyberpunk é Série + Anime, Akira é Filme + Anime.
2. **Categorias** que o dono amplia (Anime, Documentário, Infantil…). Um título pode ter várias,
   e elas montam as seções do início e o filtro do catálogo.
3. **Gêneros** em lista própria, em árvore (Fantasia › Isekai), com o mesmo vocabulário para filme e
   TV. Um gênero pode ser ligado a uma categoria, e então só é sugerido quando o título a tem.
4. **Tags** planas, como hoje.
5. **Nomes multilíngues** nos quatro eixos de classificação (categorias, gêneros, tags e coleções):
   um nome por idioma, com a tela por ora em pt-BR.
6. **Coleções aninhadas**: uma coleção contém títulos e outras coleções, pode estar em mais de uma
   coleção, tem um tipo de uma lista fixa e dá a cada item um papel e uma ordem.
7. **Criar coleção no editar do título.** Sem imagem do TMDB (série, coleção feita à mão), a coleção
   herda o pôster e o fundo do título em que se está.
8. Telas novas e alteradas desenhadas com os skills `impeccable` e `frontend-design`.

## Fora do escopo

- Trocar o idioma da interface e traduzir os títulos, sinopses e episódios (a frente multilíngue).
  Aqui só o banco e o contrato dos eixos de classificação nascem multilíngues.
- Tradução automática (serviço). Os nomes vêm do TMDB ou do dono.
- Juntar duas tags numa só, e juntar títulos duplicados (o caso Cyberpunk 7/8).
- A tela da série com a lista de episódios no estilo dos streamings. É outra frente (ver "Onde se
  liga a tela da série").
- Recomendações de títulos que não estão no catálogo.
- Classificação indicativa (idade) e perfis.

## Anti-objetivos (falha mesmo funcionando)

- Ter de escolher entre "série" e "anime" (ou entre "filme" e "documentário") para um mesmo título.
- Algo aplicar sozinho categorias, gêneros, tags ou coleções sem passar pelo dono. O TMDB sugere, o
  dono confirma. Na Entrada, a confirmação é o próprio classificar, com as sugestões visíveis e
  removíveis antes dele.
- Perder classificação feita à mão ao vincular o TMDB de novo (vale o `collection_refusals` de hoje).
- O mesmo conceito duplicado por idioma ("dystopia" e "distopia" como duas tags).
- Gêneros com nomes de dois vocabulários ("Action & Adventure" ao lado de "Ação").

## Abordagens consideradas

- **A: um modelo genérico só.** "Nós" de qualquer tipo numa árvore, ligados aos títulos. É o mais
  amplo (um eixo novo não pede código), mas tudo vira a mesma coisa na tela e nas regras. É o
  "tudo vira tag com tipo" já descartado no desenho anterior: a franquia perde a ordem e se mistura.
- **B, escolhida: eixos explícitos, cada um com a forma que lhe cabe.** Formato fixo; categorias e
  gêneros que o dono amplia; tags planas; coleções aninhadas com tipo, papel e ordem. Aproveita as
  tabelas de hoje. Um eixo inteiro novo pede código; categorias, gêneros, tags e coleções novas não.
- **C: o mínimo.** Pai e filho nas coleções, anime como tipo, gêneros planos. É barato, mas mantém a
  escolha excludente entre série e anime e não chega no "amplo".

O dono escolheu B depois de ver o caso Cyberpunk resolvido como Série + Anime.

## Decisões do dono (2026-12-07)

| Pergunta | Decisão |
|---|---|
| Caminho | B, eixos explícitos |
| Uma coleção dentro de mais de uma | Sim, vários pais (ex.: Homem-Aranha em Marvel e em Universo Sony); o servidor impede ciclo |
| Tipo da coleção | Lista fixa: Universo, Franquia, Saga, Coleção temática, Estúdio |
| Gêneros próprios de anime (Isekai, Mecha, Shounen) | Gênero da árvore ligado à categoria: só é sugerido quando o título tem a categoria |
| Tags em inglês | Ficam. O app vai ser multilíngue; "dystopia" é o nome `en` de uma tag que ganha o `pt-BR` quando o dono quiser |
| Multilíngue | Já no banco, nos quatro eixos de classificação; as telas editam e mostram pt-BR por ora |

## Modelo

### Os eixos

```
Formato     filme | série | outro              fixo; decide se há temporadas e episódios
Categoria   Anime, Documentário, Reality...    o dono cria; várias por título; montam as seções
Gênero      Ação, Fantasia › Isekai            árvore; o dono cria; opcionalmente preso a uma categoria
Tag         distopia, baseado em livro         plana; o dono cria; aceita palavra-chave do TMDB
Coleção     Universo › Franquia › títulos      aninhada, vários pais, tipo fixo, papel e ordem por item
```

Exemplos:

- Cyberpunk: Mercenários = Série · Anime · Ação, Ficção científica · tag cyberpunk · coleção
  "Cyberpunk" (Franquia; imagem herdada da série).
- Akira = Filme · Anime · Ficção científica.
- Jogos Vorazes: A Cantiga dos Pássaros e das Serpentes = Filme · Aventura, Ficção científica ·
  coleção Jogos Vorazes (Franquia), papel **prelúdio**.
- Homem-Aranha (Franquia) dentro de Marvel (Universo) e de Universo Sony (Universo).
- Um reality = Série · Reality. Um especial de stand-up = Filme · Stand-up.

### Formato

`titles.kind` continua com o nome da coluna e passa a valer `movie | series | other`. A tela chama o
campo de **Formato** e mostra Filme, Série e Outro. Episódico é só `series`.

### Categorias

Começam com: Anime, Documentário, Infantil, Reality, Talk show, Novela, Stand-up (decisão minha).
O dono cria, renomeia, reordena e apaga. A categoria nada decide da estrutura do título. Cada uma tem
uma `slug` estável (`anime`), usada pelo código para as sugestões do TMDB e pelas URLs.

### Gêneros

Árvore (`parent_id`). Escolher um filho não põe o pai sozinho no título. Filtrar pelo pai traz os
títulos do pai e dos filhos. A semente é o vocabulário do TMDB (filme + TV), em pt-BR e en, já
desdobrado. Gêneros com `category_id` só aparecem nas sugestões quando o título tem essa categoria. A
semente traz os de anime (Isekai, Mecha, Shounen, Shoujo, Seinen, Slice of life, Mahou shoujo) presos
a Anime e os de documentário (Natureza, True crime, Biografia, Esporte) presos a Documentário
(decisão minha).

### Do TMDB para os eixos

O TMDB mistura categorias na lista de gêneros de TV. A tabela abaixo fica no código, em
`packages/shared/src/rules/` (decisão minha; é fixa e pequena, e o TMDB não muda esses ids):

| TMDB (id) | Vira |
|---|---|
| Action & Adventure (10759) | gêneros Ação + Aventura |
| Sci-Fi & Fantasy (10765) | gêneros Ficção científica + Fantasia |
| War & Politics (10768) | gêneros Guerra + Política |
| Kids (10762) | categoria Infantil |
| Reality (10764) | categoria Reality |
| Talk (10767) | categoria Talk show |
| Soap (10766) | categoria Novela |
| News (10763) | nada (sem categoria na semente) |
| Documentary (99) | categoria Documentário |
| Animation (16) | gênero Animação; e, com `original_language = ja`, sugere a categoria Anime |
| demais | o gênero de mesmo id |

A ligação "id do TMDB → gênero do catálogo" mora na própria linha do gênero (`genres.tmdb_genre_id`).
A tabela acima só cobre os ids que não viram um gênero só.

### Nomes multilíngues

Cada eixo de classificação tem uma tabela de nomes: um nome por idioma (`lang` no formato BCP 47 que
`LanguageCodeSchema` aceita: `pt-BR`, `en`, `ja`). O nome dobrado (minúsculas, sem acento, como
`titles.name_fold`) é único **por idioma** em cada eixo. "Homem-Aranha" em pt-BR só existe uma vez
entre as coleções, mas pode coincidir com um nome em outro idioma.

Exibição: o idioma pedido, depois `pt-BR`, depois `en`, depois o primeiro que existir. Por ora, o
idioma pedido é sempre `pt-BR`. A API devolve o nome já resolvido (`name`) e, nas rotas de edição,
todos os nomes (`names: { [lang]: string }`).

Origem dos nomes:
- palavra-chave do TMDB: chega em inglês e grava o nome `en` da tag e a ligação em
  `tag_tmdb_keywords`. A tabela `tmdb_keyword_names` some, e a tag passa a ser a memória: a próxima
  vez que a mesma palavra-chave aparecer, ela cai na tag ligada, com o nome pt-BR que o dono tiver
  posto. Várias palavras-chave podem cair na mesma tag ("dystopia" e "dystopian future" em
  "distopia");
- gênero do TMDB: a semente traz pt-BR e en;
- coleção do TMDB: o nome pt-BR da busca, sem o sufixo de coleção (regra de hoje), e o en quando vier;
- digitado pelo dono: grava no idioma da tela (pt-BR).

### Coleções aninhadas

- **Tipo** (`kind`): `universe` (Universo), `franchise` (Franquia), `saga` (Saga), `theme` (Coleção
  temática, ex.: "Filmes de Natal"), `studio` (Estúdio, ex.: Pixar, Studio Ghibli). Padrão `franchise`.
  O tipo decide o visual da página (ver Telas).
- **Item**: um título **ou** uma coleção filha, com `position` (ordem manual, a da história) e
  `role`: `main` (principal), `prequel` (prelúdio), `sequel` (continuação), `spinoff` (spin-off),
  `special` (especial ou curta), `crossover`, `related` (relacionado). Padrão `main`. Papel e ordem
  valem para os dois tipos de item. A ordem de lançamento não é guardada: a tela ordena pelo ano.
- **Vários pais**: a mesma coleção pode ser item de várias. **Sem ciclo**: ao pôr B dentro de A, o
  servidor percorre as filhas de B (e as filhas delas) e recusa com 409 se encontrar A, ou se A = B.
- **Filtro por coleção** (`listTitles?collection=`) traz os títulos da coleção e de todas as
  descendentes, sem repetir (decisão minha; o universo mostra tudo o que há nele).
- **Recusas do TMDB** (`collection_refusals`) continuam como hoje.
- **Imagem**: o pôster e o fundo continuam na coleção. Coleção do TMDB baixa como hoje. Coleção criada
  no editar sem TMDB copia o `poster_path` e o `backdrop_path` do título. Os dois guardam a imagem
  pela mesma `imageRel` (conferido: `collections.ts` a importa de `titles.ts`), então a cópia é da
  referência, sem baixar nada. Na página da coleção, "Trocar imagem" deixa escolher o pôster e o
  fundo de qualquer título da coleção (ou das descendentes).

## Dados

Migração nova `0004_organizacao_catalogo`, escrita à mão nos dois bancos (`prisma/mysql/migrations` e
`prisma/sqlite/migrations`). **Não** usar `npm run db:migracao`, que esvazia o banco sombra. O
`schema.prisma` é a fonte, e o do SQLite sai por `npm run db:gerar`. Regras que o Prisma não descreve
(CHECK, gatilhos) vão escritas na migração, como na 0001.

### Tabelas novas

- **categories**: `id`, `slug` (único), `position`, `created_at`, `updated_at`.
- **category_names**: `id`, `category_id` (apaga junto), `lang`, `name`, `name_fold`; únicos
  (`category_id`, `lang`) e (`lang`, `name_fold`).
- **title_categories**: `id`, `title_id`, `category_id` (os dois apagam junto); único no par.
- **genres**: `id`, `slug` (único, nulo; a semente tem slug e o gênero criado pelo dono não),
  `parent_id` (nulo; apagar o pai solta os filhos para a raiz), `category_id` (nulo; apagar a categoria
  solta o gênero), `tmdb_genre_id` (único, nulo), `created_at`, `updated_at`.
- **genre_names**: como `category_names`, para gêneros.
- **tag_names**: como `category_names`, para tags.
- **collection_names**: como `category_names`, para coleções.

### Tabelas alteradas

- **title_genres**: troca `name` por `genre_id` (apagar o gênero apaga a ligação), mantém `position`,
  e ganha o único (`title_id`, `genre_id`).
- **tags**: perde `name` e `name_fold` (vão para `tag_names`).
- **tag_tmdb_keywords** (nova): `id`, `tmdb_keyword_id` (único), `tag_id` (apaga junto). É a
  memória das palavras-chave; uma tag pode ter várias.
- **collections**: perde `name` e `name_fold` (vão para `collection_names`) e ganha `kind`
  (padrão `franchise`).
- **collection_items**: `title_id` passa a nulo; ganha `child_collection_id` (nulo, apaga junto) e
  `role` (padrão `main`). CHECK: exatamente um dos dois preenchido. Únicos (`collection_id`,
  `title_id`) e (`collection_id`, `child_collection_id`). Nos dois bancos, o único com nulo aceita
  várias linhas com nulo, que é o que se quer.
- **titles.kind**: valores `movie | series | other`.
- **tmdb_keyword_names**: removida, depois de levar os dados.

### Migração dos dados (na própria 0004)

1. `titles.kind = 'anime'` vira `series` mais a categoria `anime`. No banco real são 0 linhas, mas a
   migração cobre o caso. O mesmo para `incoming_files.suggested_kind` (o JSON
   `suggestion` não guarda tipo; conferido no banco real e em `incoming-store.ts`).
2. A semente de categorias e gêneros (pt-BR e en), com os ids do TMDB.
3. Cada `title_genres.name` distinto se resolve assim: pelo nome pt-BR ou en da semente, dobrado; os
   nomes duplos de TV se desdobram em dois gêneros; o que não casar vira um gênero novo sem slug, com
   o nome em pt-BR. No banco real, os 8 nomes distintos casam todos com a semente ou se desdobram.
   O SQL não tira acento. Então a semente já vai com o `name_fold` calculado, e o gênero novo entra
   com `LOWER(name)`. Depois do `migrate deploy`, o `migrar()` recalcula com `fold()` o `name_fold`
   das quatro tabelas de nomes onde ele difere (é idempotente e as tabelas são pequenas). Decisão
   minha. Isso cobre as instalações em SQLite dos amigos: o padrão do instalador é `sqlite`, e elas
   podem ter gêneros fora da semente.
4. Cada tag atual: se o `name` é o texto de uma linha de `tmdb_keyword_names`, ele vira o nome `en`,
   e cada linha que casa vira uma ligação em `tag_tmdb_keywords`. Sem linha, a tag foi digitada pelo
   dono e o nome vira `pt-BR`. As linhas de `tmdb_keyword_names` sem tag também viram tag (sem
   título) com o nome `en` e a ligação, para não perder a memória. No banco real, as 68 linhas estão
   em inglês e as 40 tags têm linha (medido em 2026-12-07).
5. Cada coleção: o `name` vira o nome pt-BR, e o `kind` fica `franchise`.

O `db:copiar` (`apps/api/src/db/copiar.ts`, que leva um SQLite antigo para o banco novo) grava
`title_genres.name`. Ele passa a resolver cada nome pelo mesmo caminho do passo 3 (semente, desdobra
ou cria), em código. Decisão minha.

## API (contrato em `packages/shared`)

Permissão de escrita igual à de editar título hoje (`requireActor`). Toda mudança entra na atividade.
`ActivityEntity` ganha `category`, `genre` e `tag`.

- **Enums novos**: `TitleKind = movie | series | other`; `CollectionKind`; `CollectionRole`.
- **Títulos**
  - `getTitle` e `listTitles` (item): `categories: [{ id, slug, name }]`;
    `genres: [{ id, name, parentId }]` (hoje são strings); `tags: [{ id, name }]`;
    `collections: [{ id, name, kind, role, position }]` (as coleções em que o título está direto) e
    `collectionPaths`: os caminhos até a raiz, para a trilha "Marvel › Homem-Aranha" (decisão minha).
  - `updateTitle` aceita `categories: number[]`, `genres: (id | { name })[]` (nome novo cria o gênero
    em pt-BR), `tags: ({ id } | { name } | { tmdbKeywordId, name })[]` (com `tmdbKeywordId`, acha ou
    cria a tag e grava o nome `en`), e `collections: ({ id, role? } | { tmdbId, name, posterPath,
    backdropPath } | { name, kind? })[]`. A forma `{ name }` cria a coleção ao salvar com a imagem do
    título; se já existe coleção com esse nome pt-BR, usa a existente.
  - `listTitles` ganha `category` (slug) e troca `genre` (nome) por `genre` (id), incluindo os filhos;
    `collection` passa a incluir as descendentes.
  - `getSimilar`: os pontos passam a contar ids. Categoria em comum vale 1, gênero 1, tag 2 (decisão
    minha). Ficam de fora os títulos das coleções do tipo Franquia e Saga em que o título está e os
   das Franquias e Sagas irmãs sob o mesmo pai. Temática, Estúdio e Universo não excluem: os outros
   filmes de Natal ou da Pixar são bons parecidos (decisão minha).
- **Classificação (Entrada)**: `newTitle` ganha `categories: number[]` e `genres: number[]`. A tela
  vem preenchida pelas sugestões do TMDB e o dono pode tirar antes de classificar.
- **TMDB**: `tmdbDetails` passa a devolver `genres: [{ tmdbId, name }]`, `originalLanguage` e a
  sugestão já traduzida para o catálogo:
  `suggested: { categoryIds: number[], genreIds: number[] }`, montada pela tabela "Do TMDB para os
  eixos". O cliente lê `original_language` e os ids dos gêneros.
- **Eixos** (rotas novas ou alteradas; todas devolvem `name` resolvido e `names`):
  - `listCategories`, `createCategory { names }`, `updateCategory { names?, position? }`,
    `deleteCategory` (tira dos títulos e solta os gêneros presos);
  - `listGenres` (árvore achatada com `parentId`, `categoryId` e contagem; `q` opcional),
    `createGenre { names, parentId?, categoryId? }`, `updateGenre`, `deleteGenre`;
  - `listTags` (`q` opcional, com contagem), `updateTag { names }`, `deleteTag`. A tag sem título **não** é mais
    apagada sozinha, porque ela guarda os nomes e as palavras-chave que o dono acertou (mudança em
    relação a hoje, `dropOrphanTags` em `tags.ts`). As sugestões do campo de etiquetas escondem as
    tags com contagem zero, a não ser quando casam com uma palavra-chave do TMDB do título. A tela
    Classificação lista todas, com a contagem, para o dono apagar (decisão minha);
  - `updateCategory`, `updateGenre` e `updateTag` com nome que colide no mesmo idioma: 409.
- **Coleções**
  - `listCollections` ganha o filtro `kind` e `root=true` (só as que não estão dentro de nenhuma);
  - `getCollection` devolve `kind`, `parents: [{ id, name }]`,
    `items: [{ type: 'title', role, position, title } | { type: 'collection', role, position, collection }]`;
  - `createCollection { names, kind?, tmdbCollectionId?, imageFromTitleId? }`;
  - `updateCollection { names?, kind?, items?: [{ titleId | collectionId, role }] (na ordem),
    posterFromTitleId?, backdropFromTitleId? }`, que recusa ciclo com 409;
  - `deleteCollection` apaga só o grupo (as filhas ficam e, sem outro pai, viram raiz);
  - `fillCollectionsFromTmdb` como hoje.

## Telas

Todas as telas novas e alteradas passam pelo `impeccable` e pelo `frontend-design` (e pelo
`frontend-design-extras`, que acompanha o segundo), dentro do sistema visual de
`2026-12-05-web-sistema-visual.md`. O campo de etiquetas (`ChipInput`) continua sendo o componente
de escolha.

- **Entrada, linha do arquivo**: "Formato" com três botões (Filme, Série, Outro). Abaixo,
  "Categorias" e "Gêneros" em etiquetas, vindas das sugestões do TMDB e removíveis antes de
  classificar. Ao escolher um título já existente, a linha mostra a classificação dele, só leitura.
- **Editar, Dados do título**: Formato; Categorias; Gêneros (mostrados como "Fantasia › Isekai",
  filtrados pelas categorias do título, com "Criar 'X'"); Tags (palavras-chave do TMDB como sugestão
  de um clique, aceitas com o nome em inglês); Coleções com "Criar 'X'", que cria ao salvar, e o
  papel de cada uma escolhido na própria etiqueta (decisão minha; o visual fica com o `impeccable`).
  O texto "use a página Coleções" sai.
- **Página do título**: categorias e gêneros como links para o catálogo filtrado; trilha das coleções
  ("Marvel › Homem-Aranha"); uma prateleira por coleção direta, com o papel do título marcado;
  "Parecidos".
- **Catálogo**: filtros de formato, categoria, gênero (em árvore) e tag.
- **Início**: uma prateleira por categoria com títulos ("Animes", "Documentários"), na ordem das
  categorias, e a prateleira "Coleções" só com as raízes.
- **Coleções** (`/colecoes`): as raízes, agrupadas por tipo (Universos, Franquias, Estúdios…). Criar
  com nome e tipo. Segue "Buscar coleções no TMDB".
- **Página da coleção** (`/colecao/[id]`), pelo tipo:
  - Universo e Estúdio: fundo grande; uma prateleira por coleção filha, na ordem; e os títulos
    soltos numa prateleira própria;
  - Franquia e Saga: os títulos na ordem da história, com o papel de cada um, e a troca
    "ordem da história / ordem de lançamento"; as coleções filhas (spin-offs) como prateleira abaixo;
  - Temática: grade.
  - Edição: renomear, trocar o tipo, adicionar título ou coleção, ordenar (subir e descer), trocar o
    papel, tirar, trocar a imagem, apagar o grupo. A trilha dos pais fica no topo.
- **Classificação** (`/classificacao`, nova, no menu "Gerenciar"): três abas, Categorias (ordenar,
  renomear em pt-BR e en, apagar), Gêneros (árvore: criar filho, mover de pai, prender a uma
  categoria, renomear, apagar) e Tags (renomear em pt-BR e en, apagar, com a contagem de títulos).

## Onde se liga a tela da série

A tela da série (episódios no estilo dos streamings, com o `impeccable`) é outra frente. Ela se liga
aqui pela página do título: o cabeçalho usa as categorias, os gêneros e a trilha das coleções
definidos acima, e a seção de temporadas e episódios é dela. O formato `series` continua sendo o que
faz a página mostrar temporadas.

## Decisões deixadas a quem constrói

- Nomes de componentes, índices e funções além dos citados.
- Visual de cada tela, pelo `impeccable` e pelo `frontend-design`.
- Como o modo simulado (`mocks`) representa categorias, gêneros e coleções aninhadas.
- Lista completa da semente de gêneros, partindo das duas listas do TMDB em pt-BR e en.

## Pendências (não desta entrega)

- Interface multilíngue e escolha de idioma pelo visitante.
- Juntar duas tags (ou dois gêneros) numa só.
- Juntar os títulos duplicados que já estão no banco (Cyberpunk 7 e 8).
- Coleção sugerida pelo TMDB já na Entrada.
