# Plano: badges de classificação, resolução e áudio, e mais dados do TMDB

Desenho: [2026-12-08-badges-e-dados-tmdb-design.md](../design/2026-12-08-badges-e-dados-tmdb-design.md) (aprovado em
2026-12-08). Três partes, cada uma com uma migração escrita à mão (MySQL e SQLite) e o `npm run check` passando no fim.

## Decisões de quem constrói

- **Faixa automática e faixa manual em colunas separadas** (`age_rating`, `age_rating_source` e `age_rating_manual`). A
  sincronização só escreve as automáticas, então nunca troca a manual; limpar a manual devolve na hora a automática, sem
  pedido ao TMDB. O contrato expõe a faixa que vale (`ageRating`) e de onde ela vem (`ageRatingSource`: `br`, `us`, `manual`).
- **Países em texto** (`countries`, códigos separados por vírgula): só a ficha os mostra, nada filtra por eles.
- **Qualidade e áudio calculados na leitura**, sobre as versões e faixas prontas e ligadas; não vão para o banco.
- **"Atualizar dados do TMDB"** (`POST /titles/:id/tmdb-refresh`) relê o título sem cache e grava só os campos que são do
  TMDB. Nome, sinopse, imagens, gêneros e a faixa manual nunca são tocados por ela, o que cumpre "preservar o que o dono
  editou" sem precisar saber o que ele editou.
- **Lote no navegador**: a tela chama o refresh título a título com intervalo de 300 ms (o mesmo do preenchimento de
  coleções), mostra o progresso e para no botão. Um pedido de detalhes por título, cerca de 3 por segundo, bem abaixo do
  limite do TMDB (≈ 50 por segundo). Nada roda sozinho na subida.
- **Título novo ou vínculo novo com o TMDB** dispara o refresh em segundo plano, como o classify já faz com as temporadas.
  O editor já pediu os detalhes antes de salvar, então a leitura sai do cache de 24 h e não custa pedido.

## Parte 1: classificação, nota, frase, situação, país, badges, atualizar

Migração `0005_dados_tmdb` (MySQL e SQLite): colunas novas em `titles`.

| Tarefa | Arquivos | Teste primeiro |
|---|---|---|
| 1.1 Contrato | `packages/shared/src/domain/{enums,entities}.ts`, `api/routes.ts`, teste de contagem de rotas | contagem de rotas e formas novas |
| 1.2 Leitura do TMDB | `apps/api/src/tmdb/client.ts` (`release_dates`/`content_ratings`, conversão EUA → Brasil, nota, frase, situação, estreia, países; opção sem cache) | tabela de conversão, Brasil antes dos EUA, valor fora da lista ignorado, cinema preferido |
| 1.3 Banco e catálogo | `schema.prisma`, migrações 0005, `mappers.ts`, `titles.ts` (faixa manual no PATCH, qualidade na lista, qualidade e áudio no detalhe), rota de refresh, gancho no create/update/classify | refresh não troca manual, nem nome e sinopse; limpar a manual volta à automática; qualidade pela melhor versão pronta; áudio dublado/legendado/5.1 |
| 1.4 Telas | `RatingBadge`/`QualityBadge` em `lib/ui`, `PosterCard` (badges sobre o pôster, somem com a prévia), página do título (badges ao lado do formato, nota, frase, situação, países, botão "Atualizar dados do TMDB"), editor (escolha da faixa), lote na tela de organização, mocks | contraste das cores, regra de áudio e de rótulo da situação, mocks com as formas novas |

1.2 e 1.4 correm em paralelo (arquivos separados); 1.3 depois de 1.2, na mesma frente da API. Revisão da parte inteira no fim.

## Parte 2: elenco, direção, criação e empresas

Migração `0006_pessoas_empresas`: `people` (id do TMDB, nome, foto), `title_credits` (título, pessoa, papel `cast` /
`director` / `creator`, personagem, ordem), `companies` (id do TMDB, nome, logo) e `title_companies` (título, empresa, tipo
`studio` / `network`).

| Tarefa | Arquivos | Teste primeiro |
|---|---|---|
| 2.1 Leitura | `client.ts`: `credits` (filme) ou `aggregate_credits` (série), 20 primeiros do elenco, direção ou criadores, produtoras e canais | recorte do elenco, direção só de `job: Director`, criadores da série, personagem da série vindo de `roles` |
| 2.2 Banco e catálogo | schema, migração 0006, refresh grava pessoas e empresas, detalhe traz créditos e empresas, filtro `person` na lista | refresh troca os créditos sem duplicar pessoa; filtro por pessoa |
| 2.3 Telas | ficha com direção ou criação, faixa do elenco com foto, estúdios e canal; pessoa abre o catálogo filtrado | mocks e rótulos |

## Parte 3: trailer e logo

Migração `0007_trailer_logo`: `trailer_key` e `logo_path` em `titles`.

| Tarefa | Arquivos | Teste primeiro |
|---|---|---|
| 3.1 Leitura | `client.ts`: `videos` (YouTube, trailer oficial em português, depois inglês) e `images` (logo pt, en, sem idioma), com `include_image_language` e `include_video_language` | escolha do trailer e do logo |
| 3.2 Banco e catálogo | schema, migração 0007, refresh grava trailer e logo (logo baixado como o pôster) | refresh grava a chave e o caminho |
| 3.3 Telas | botão "Trailer" com diálogo e quadro de `youtube-nocookie.com` carregado só no clique; logo no destaque da home e no topo do título; CSP com `frame-src` do domínio sem cookies | CSP, diálogo, logo com o nome de texto alternativo |

## Pronto quando (cada parte)

`npm run check` passa; a página do título e os cards mostram os badges no mock em desktop e celular; `docs/features/`
atualizado; uma revisão do ramo inteiro.
