# Tags, coleções e parecidos

Desenho de 2026-12-06. Caminho escolhido pelo dono: "Caminho A" (três peças separadas).

## Intenção

Organizar o catálogo como nos streamings: juntar franquias e universos, mostrar parecidos de
verdade e etiquetar os títulos. O que der vem preenchido do TMDB, e a escolha de gêneros, tags e
coleções é por digitar e selecionar (etiquetas removíveis), com sugestões do que o catálogo já tem.

O que o dono disse, ao pé da letra (2026-12-06):

- "não precisa ser nos generos como tag, mas é bom para associar, e outro para tags"
- associar "ou por generos ou por tags ou por ambos de uma forma que ficaria bacana para separar
  franquias, universos, ou relacionados, e criar similares, franquia e etc, igual streaming mesmo"
- "de preferencia que viesse preenchido do TMDB"
- "ir digitando e selecionando e virar aquelas seleções iguais os comuns de bons sistemas" e "usar o
  que já temos de default nos Generos e tags"
- pediu o `impeccable` no desenho dos campos de seleção.

## O que o TMDB entrega (medido em 2026-12-07 01:36 UTC, token do `.env`, 3 pedidos)

| Pedido | Resultado |
|---|---|
| `/movie/70160?language=pt-BR&append_to_response=keywords,recommendations` | `belongs_to_collection` = `{id: 131635, name: "Jogos Vorazes: Coleção"}`; 25 palavras-chave, todas em inglês ("dystopia", "based on young adult novel", "cynical", "assertive", "depressing"...); as 5 primeiras recomendações são 4 da franquia e "A Série Divergente: Insurgente" |
| `/collection/131635?language=pt-BR` | 4 partes, nomes em português, com data: 2012, 2013, 2014, 2015. O prelúdio de 2023 (A Cantiga dos Pássaros e das Serpentes) **não está** na coleção |
| `/tv/1396?language=pt-BR&append_to_response=keywords` | série sem o campo `belongs_to_collection`; 27 palavras-chave em inglês (em `keywords.results`, não `keywords.keywords`) |

Consequências: a coleção do TMDB é boa de partida, mas precisa de ajuste à mão; série só entra em
coleção à mão; palavra-chave do TMDB não pode virar tag sozinha (inglês e ruído).

## Objetivos

1. **Gêneros** continuam no armazenamento de hoje (`title_genres`), com campo de etiquetas no lugar
   do texto separado por vírgula. Sugestões: gêneros já usados no catálogo e os do título no TMDB
   (os que o `tmdbDetails` já traz; nada de lista geral do TMDB).
2. **Tags**: lista própria do catálogo, ligada aos títulos, com o mesmo campo de etiquetas.
   Sugestões: tags já usadas e as palavras-chave do TMDB do título.
3. **Coleções** (franquia ou universo): grupo com nome e ordem. Um título pode estar em várias
   ("Homem de Ferro" e "Marvel"). A coleção do TMDB cria e preenche.
4. **Parecidos** calculados por tags e gêneros em comum, sem repetir o que já está na coleção.
5. **Navegação**: tag e gênero viram filtro do catálogo; coleções aparecem no início e têm página.

## Fora do escopo

- Traduzir palavra-chave automaticamente (serviço de tradução). A tradução é a do dono, lembrada.
- Recomendações do TMDB de títulos que não estão no catálogo.
- Páginas abertas para buscador (SEO de Google). As páginas são do app, como hoje.
- Universo com subcoleções (hierarquia). Título em várias coleções resolve "Marvel" e "Homem de Ferro".
- Renomear ou juntar tags numa tela própria (fica para depois; ver "Pendências").

## Anti-objetivos (falha mesmo funcionando)

- Catálogo cheio de tags em inglês ou de adjetivos como "cynical" porque algo aplicou tudo sozinho.
- Vincular o TMDB de novo e perder tags ou coleções que o dono acertou à mão.
- Parecidos que só repetem a própria franquia.

## Abordagens consideradas

- **A, escolhida: três peças separadas.** Gêneros, tags e coleções, cada uma com seu campo; coleção
  com ordem; palavras-chave do TMDB como sugestão de um clique, com tradução lembrada. Custa tabelas
  novas, telas de coleção e o campo de etiquetas.
- **B: tudo vira tag com tipo** ("franquia: Jogos Vorazes"). Um mecanismo só, mais barato, mas a
  franquia perde a ordem e se mistura às tags na escolha.
- **C: só automático do TMDB.** Menos trabalho, mas tags em inglês e com ruído, franquia incompleta
  (sem o prelúdio) e nada para séries.

## Dados

Novas tabelas, nos dois bancos (MariaDB e SQLite), por migração nova (`npm run db:migracao`), com o
mesmo cuidado da migração inicial (colação binária sem pad nos nomes dobrados, gatilhos se precisar):

- **tags**: `id`, `name`, `name_fold` (único; minúsculas sem acento, como `titles.name_fold`), `created_at`.
- **title_tags**: `title_id`, `tag_id`, único no par; apagar título ou tag apaga a ligação.
- **tmdb_keyword_names** (memória de tradução): `tmdb_keyword_id` (único), `name` (o texto aceito).
  Gravada quando o dono aceita uma palavra-chave. Guarda o texto, não a tag, para a tradução
  sobreviver quando a tag some por ficar sem título (decisão minha).
- **collections**: `id`, `name`, `name_fold` (único), `tmdb_collection_id` (único, nulo), `poster_path`,
  `backdrop_path` (nulos; imagens baixadas como as do título), `created_at`, `updated_at`.
- **collection_items**: `collection_id`, `title_id`, `position`; único em (`collection_id`, `title_id`);
  apagar título ou coleção apaga a linha.
- **collection_refusals**: `collection_id`, `title_id`, único no par. Gravada quando o dono tira um
  título de uma coleção que tem `tmdb_collection_id`; o lote e a sugestão do TMDB pulam o par, e o
  título só volta se o dono o puser de novo (o que apaga a recusa). Decisão minha, para o segundo
  anti-objetivo.

Tag sem nenhum título é apagada quando o último título a solta (não fica sugerindo). Coleção vazia
continua existindo até o dono apagar (pode estar sendo montada).

## API (contrato em `packages/shared`)

- `tmdbDetails` passa a trazer, além do que já traz:
  - `collection`: `{ tmdbId, name, posterPath, backdropPath }` ou `null` (só filme tem);
  - `keywords`: `[{ tmdbId, name, tagName }]`, em que `tagName` é a tradução lembrada (ou `null`).
  Um pedido só ao TMDB (`append_to_response=keywords`); a forma das palavras-chave difere entre filme
  (`keywords.keywords`) e série (`keywords.results`).
- `getTitle` passa a trazer `tags: [{ id, name }]` e `collections: [{ id, name, position }]`.
- `updateTitle` aceita:
  - `tags: [{ name, tmdbKeywordId? }]`: substitui as tags do título; nome novo cria a tag (achada
    pelo nome dobrado); com `tmdbKeywordId`, grava ou atualiza a memória de tradução;
  - `collections: [{ id } | { tmdbId, name, posterPath, backdropPath }]`: substitui as coleções do
    título; a forma com `tmdbId` acha ou cria a coleção ao salvar (escolher na busca não cria nada
    antes de salvar); ao entrar numa coleção, o título ganha a posição pelo ano entre os que já
    estão, e quem já estava mantém a posição.
- Novas rotas:
  - `listGenres` e `listTags` (`q` opcional, devolvem nome e quantos títulos usam), para as sugestões;
  - `listCollections` (paginado, com contagem e capa), `getCollection` (com os títulos em ordem);
  - `createCollection { name, tmdbCollectionId? }`: com `tmdbCollectionId` já existente, devolve a
    existente (não duplica); com TMDB, baixa a capa;
  - nome da coleção do TMDB: sem o sufixo de coleção ("Jogos Vorazes: Coleção" vira "Jogos Vorazes";
    também " - Coleção", " Collection"). Se já há coleção com o mesmo nome dobrado e sem TMDB, ela
    ganha o `tmdb_collection_id` em vez de dar conflito; com outro TMDB, o nome novo leva o ano da
    primeira parte. Decisão minha; vale para o salvar do título, o `createCollection` e o lote;
  - `updateCollection { name?, order?: titleIds[] }` e `deleteCollection` (apaga só o grupo);
  - `getSimilar(titleId)`: até 12 títulos fora das coleções do título, por pontos (2 por tag em comum,
    1 por gênero em comum; empate pelo ano mais próximo); sem nenhum ponto, cai no mesmo tipo, como hoje;
  - `fillCollectionsFromTmdb`: para cada filme vinculado ao TMDB, busca a coleção e entra nela se
    ainda não está e não há recusa para o par (estar noutra coleção, manual, não impede).
    Cria a coleção se preciso. Devolve quantos títulos entraram e em quais coleções. Roda em série, com
    intervalo entre pedidos.
- `listTitles` ganha os filtros `tag` e `collection`.
- Atividade: mudanças de tags e coleções do título entram no antes/depois da edição do título;
  coleção ganha entidade própria (criar, editar, apagar, preencher pelo TMDB).
- Permissão: igual à de editar título hoje (`requireActor`, quem tem apelido).

## Telas

O desenho visual segue o sistema que o app já tem, e o campo de etiquetas passa pelo `impeccable`.

- **Campo de etiquetas** (componente único, usado em gêneros, tags e coleções): digita, aparece a
  lista de sugestões filtrada, Enter ou clique adiciona, cada escolha vira etiqueta com botão de
  remover, Backspace no campo vazio remove a última. Teclado e leitor de tela como um combobox de
  verdade. Sem sugestão que case, oferece "Criar 'texto'".
- **Editar, Dados do título**: Gêneros e Tags com o campo de etiquetas. Abaixo das Tags, as
  palavras-chave do TMDB do título como sugestões; clicar põe o nome no campo, já selecionado, para
  o dono aceitar com Enter ou digitar a tradução por cima. Se há tradução lembrada, a sugestão já
  aparece traduzida.
- **Editar, Coleções**: campo de etiquetas de coleções, dentro do mesmo formulário de "Dados do
  título" e salvo pelo mesmo botão (um `updateTitle` só, como hoje). Ao escolher um resultado na busca do TMDB,
  a coleção do TMDB já entra como etiqueta (removível antes de salvar). Título já vinculado mostra a
  coleção do TMDB como sugestão de um clique.
- **Página do título**: uma prateleira por coleção ("Jogos Vorazes", em ordem); "Parecidos" vem de
  `getSimilar`; tags e gêneros viram links para o catálogo filtrado.
- **Catálogo**: filtro por tag ao lado do de gênero.
- **Início**: prateleira "Coleções" com as capas e o link "Ver todas".
- **Lista de coleções** (`/colecoes`): todas, com capa e quantos títulos; botão "Buscar coleções no
  TMDB" (o preenchimento em lote, com o resultado ao fim); entra no menu "Gerenciar" do cabeçalho.
  Decisão minha.
- **Página da coleção** (`/colecao/[id]`): capa, nome, títulos em ordem; renomear; mudar a ordem
  (subir e descer); tirar título; apagar o grupo.

## Decisões deixadas a quem constrói

- Nomes de componentes, de tabelas e índices além dos citados.
- Visual da página da coleção e das etiquetas, dentro do sistema atual e pelo `impeccable`.
- Intervalo entre pedidos do preenchimento em lote (respeitando o limite do TMDB) e como mostrar o
  progresso.
- Como o modo simulado (`mocks`) representa coleções e tags.

## Pendências (não desta entrega)

- Tela para renomear, juntar e apagar tags.
- Classificação na Entrada já entrar com coleção e tags do TMDB.
