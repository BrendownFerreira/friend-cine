# Plano — API do catálogo (Friend Cine 3)

Autoridade: `docs/design/2026-12-05-friend-cine-3-design.md` (§6, §7.8, §9, §15) e os contratos de `packages/shared`
(`routes`, `UploadMetadataSchema`, entidades). Nada aqui muda o `shared` nem a migração `001`.

## Limites

- Código só em `apps/api/src/catalog/`, `apps/api/src/uploads/`, `apps/api/src/tmdb/`; testes em `apps/api/test/catalog/`.
- `app.ts` não é editado: o módulo exporta `catalogPlugin` (Fastify), registrado pela integração com
  `app.register(catalogPlugin, { hooks, fetch, scanIntervalMs })`.
- Migrações novas só em `010–019` (`0NN_catalogo_<descricao>.sql`). Este plano não precisa de nenhuma.
- Interface, logs e mensagens em português; identificadores em inglês.

## Convenções decididas

| Assunto | Decisão |
|---|---|
| Caminhos no banco | Relativos, com `/`. `sources.path` e `incoming_files.path` relativos a `DATA_DIR` (`importar/a.mkv`, `incoming/<id-tus>`, `originals/<playable>/<source>.<ext>`). `poster_path`/`backdrop_path` relativos a `DATA_DIR/images` (`tmdb/w500/abc.jpg`). |
| Contenção | Todo caminho vindo de entrada ou do banco passa por `resolveInside(base, rel)` (`path.resolve` + prefixo `base + sep`); fora da base → `AppError('FORBIDDEN', …, 403)`. |
| URLs | `posterUrl = /images/<poster_path>`; reserva do playable = `/media/<playable>/<sourceOriginal>/poster.jpg` e prévia `/media/<playable>/<source>/preview.mp4`, só quando o arquivo existe em `DATA_DIR/media`. |
| Imagem do TMDB na entrada | `posterPath` aceita caminho do TMDB (`/abc.jpg`) ou nossa URL (`/images/tmdb/<tam>/<arq>`); grava `tmdb/w500/abc.jpg` (fundo: `w1280`). Qualquer outra forma → 400. |
| Imagens | `GET /images/*`: serve de `DATA_DIR/images`; se faltar e for `tmdb/<tam>/<arq>` com tamanho permitido, baixa de `image.tmdb.org`, grava (tmp + rename) e serve, `Cache-Control` longo. Busca/sugestão: o cliente usa `/images/tmdb/w185<posterPath>`. |
| TMDB | Chave v3 (`api_key`) ou token v4 (Bearer, se começa com `eyJ`). `language=pt-BR`. Cache em memória (TTL 24 h, até 500 entradas). Sem chave → 503 `TMDB_UNAVAILABLE`; falha de rede/5xx → 503 `TMDB_UNAVAILABLE`; 404 do TMDB → 404. `fetch` injetável. |
| Conflitos | `SQLITE_CONSTRAINT_UNIQUE` → 409 `CONFLICT`. |
| Atividade | Toda rota que muda estado: `requireActor` antes de tudo; `recordActivity` dentro da mesma `db.transaction`. |
| Ganchos | `hooks.beforeDeleteMedia({ playableIds, sourceIds })` (async; a fila cancela jobs e espera processos — sessão mídia), `hooks.onPlayablesDeleted(ids)` (sala encerra salas), `hooks.onSourceCreated(source)` (mídia enfileira o probe). Todos opcionais. |
| Apagar | `beforeDeleteMedia` → transação (fontes voltam para `incoming_files` se `deleteOriginals=false`; apaga linhas; atividade) → remove `DATA_DIR/media/<playable>` (e arquivos das fontes se `deleteOriginals=true`) → `onPlayablesDeleted`. |
| Volta para a entrada | `original_name` montado do título (`Nome (Ano).ext`, `Nome S01E02.ext`) e `suggestion` com o título, ano, temporada e episódio. |
| Troca de original | Antes de apagar a antiga: posições com `state != 'off'` e `source_id` = antiga. Apaga (o gatilho desliga), insere a nova, põe `original` e essas posições em `queued` com `source_id` = nova, na mesma transação. O arquivo antigo volta para a entrada (sem órfãos, sem apagar sem confirmação). |
| Fonte custom já existente na posição | Upload com `slot` ocupado → 409 na criação do upload (apague a custom antes). |
| Movimento de arquivo | `renameSync` dentro da transação, como último passo: se falhar, o banco volta. |

## Tarefas (TDD: teste falhando → código → verde → commit)

### T1 — Base, títulos, temporadas, episódios, atividade
Arquivos: `catalog/plugin.ts` (opções, ganchos, registra rotas e varredura), `catalog/paths.ts` (`resolveInside`,
`toRel`), `catalog/mappers.ts` (linha → entidade), `catalog/titles.ts`, `catalog/activity.ts`,
`test/catalog/helpers.ts` (app com `openDb(':memory:')`, `DATA_DIR` temporário, ator, `fetch` falso).
- `listTitles`: filtros `kind`, `genre` (`json_each`), `q` (LIKE em `name`/`original_name`, `%`/`_` escapados),
  `year`, `sort` (`name` | `year` desc | `createdAt` desc), paginação, `previewUrl` e reserva do pôster.
- `getTitle` com playables (filme primeiro, depois temporada/episódio), `originalSourceId`, `originalState`.
- `createTitle`, `updateTitle` (mudar entre filme/outro e série/anime com playables → 409), `listSeasons`,
  `listEpisodes` (`playableId`, `state` da versão original, `previewUrl`, `posterUrl`), `updateEpisode` (número
  repetido → 409), `listActivity` (filtros `entity`, `entityId`, `actor`; mais recente primeiro).
- Testes: sucesso e erro de cada rota (404, 400 sem ator, 409).

### T2 — Apagar título, playable e fonte
Arquivo: `catalog/delete.ts`. Regras da tabela acima; `deleteSource` só custom (original → 400). Testes: linhas em
`incoming_files`, arquivo da fonte preservado ou apagado, `media/<playable>` removido, ganchos chamados na ordem,
atividade gravada, 404.

### T3 — TMDB e imagens
Arquivos: `tmdb/client.ts`, `tmdb/routes.ts`, `catalog/images.ts`. Testes com `fetch` falso: busca (movie/tv/multi),
detalhes, cache (segunda chamada não chama o `fetch`), sem chave → 503, erro do TMDB → 503/404, imagem baixada e
cacheada, tamanho inválido e `..` → 404/403.

### T4 — Entrada
Arquivos: `catalog/incoming.ts` (rotas), `catalog/scanner.ts`. Varredura recursiva de `DATA_DIR/importar/` com
extensões de vídeo; arquivo entra quando o tamanho repete entre duas passadas e abre com `r+` (não travado); linhas de
`importar/` cujo arquivo sumiu são removidas. `listIncoming` completa `suggestion.tmdb` pela busca (quando há chave) e
grava. `classifyIncoming`: título novo ou existente; filme/outro → playable sem episódio; série/anime exige
temporada e episódio (400), cria temporada/episódio/playable que faltarem; playable com original → 409; move para
`originals/<playable>/<source>.<ext>`; fonte `original`; 5 versões (`original` `queued` com `source_id`, demais
`off`); atividade `incoming/classify`; `onSourceCreated` após o commit. `discardIncoming` apaga o arquivo e a linha.

### T5 — Upload tus
Arquivos: `uploads/tus.ts`. `@tus/server` + `@tus/file-store` em `DATA_DIR/incoming`, rotas `UPLOAD_PATH` e
`UPLOAD_PATH/*` com `reply.hijack()`. Na criação: ator obrigatório, `UploadMetadataSchema`, playable existente,
posição livre. No fim: sem `playableId` → `incoming_files`; `slot` → fonte custom + versão `queued`/`custom`;
`replaceOriginal` → troca da original. Falha no fim (playable sumiu) → vira arquivo de entrada.

### T6 — Revisão do branch
`npm run check` e `npm run build` com 0; doc `docs/features/api-catalogo.md` (rotas, ganchos, decisões).
