# API do catálogo

Títulos, temporadas, episódios, TMDB, imagens, entrada de arquivos (pasta `importar/` e upload tus) e atividade.
Contratos em `packages/shared` (`routes`, `UploadMetadataSchema`); desenho em `docs/design/2026-12-05-friend-cine-3-design.md`
(§6, §7.8, §9, §15); plano em `docs/planos/2026-12-05-api-catalogo.md`.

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
| `GET /api/v1/titles` | filtros `kind`, `genre`, `q` (sem acento e sem caixa), `year`; `sort` name/year/createdAt; `previewUrl` e pôster de reserva |
| `GET/POST/PATCH/DELETE /api/v1/titles/:id` | `posterPath`/`backdropPath` aceitam caminho do TMDB (`/abc.jpg`) ou `/images/tmdb/<tam>/<arq>`; trocar filme/outro ↔ série/anime com vídeo ou temporada → 409 |
| `GET /api/v1/titles/:id/seasons`, `GET /api/v1/seasons/:id/episodes`, `PATCH /api/v1/episodes/:id` | número de episódio repetido → 409 |
| `DELETE /api/v1/playables/:id`, `DELETE /api/v1/sources/:id` | ver "Apagar" |
| `GET /api/v1/tmdb/search`, `GET /api/v1/tmdb/:kind/:id` | sem `TMDB_API_TOKEN` nem `TMDB_API_KEY` → 503 `TMDB_UNAVAILABLE` (modo manual) |
| `GET /images/*` | serve `DATA_DIR/images`; `tmdb/<tam>/<arq>` ausente é baixado do TMDB uma vez e guardado. Busca/sugestão: o cliente usa `/images/tmdb/w185<posterPath>` |
| `GET /api/v1/incoming`, `POST /api/v1/incoming/:id/classify`, `DELETE /api/v1/incoming/:id` | descartar apaga o arquivo (senão a varredura o traria de volta) |
| `/uploads` (tus 1.0) | cabeçalho `x-actor` em **toda** requisição tus (configure `headers` no cliente tus); limite 200 GiB; envio parado expira em 24 h; o cliente web manda `PATCH` de 50 MB (`chunkSize`), porque atrás de túnel ou proxy um pedido com o arquivo inteiro passa do limite de corpo (Cloudflare: 100 MB no plano grátis) e nunca chega ao servidor |
| `GET /api/v1/activity` | filtros `entity`, `entityId`, `actor` |

Toda rota que muda estado exige `x-actor` e grava `activity` na mesma transação.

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
- Cache do TMDB em memória (24 h, 500 entradas); imagens em disco.
- Episódio repetido na temporada e caminho repetido na entrada viram 409 nos dois bancos, vindo do erro `P2002` do Prisma (a varredura da pasta engole o `P2002` do caminho repetido).
- Classificar dois arquivos ao mesmo tempo na mesma temporada nova: no MariaDB o segundo esbarra na unicidade da temporada
  (`P2002`) ou num deadlock (`P2034`); a transação inteira é repetida uma vez (já enxerga a temporada criada) e, se falhar de
  novo, vira 409 "tente de novo". O descarte converte `P2034` no mesmo 409.
- Nome e nome original do título vão até 255 caracteres e cada gênero até 100 (schemas do `packages/shared`): acima disso, 400
  nos dois bancos, em vez de 500 no MariaDB.

## Testes

`apps/api/test/catalog/`: `titles`, `activity`, `paths`, `delete`, `tmdb`, `images`, `scanner`, `incoming`, `uploads`
(tus falado de verdade num servidor em porta aleatória). Rodam em SQLite; `npm run test:mysql` repete a suíte da API no MariaDB.

## Pendências

- `DATA_DIR/importar` em outro disco (junção) faz o classify responder 409 (`EXDEV`); mover entre discos não é feito.
- No Linux/macOS não há trava obrigatória de arquivo: só a estabilidade do tamanho entre duas passadas protege cópia em andamento.
- Parser: `Show S2 - 2019` vira episódio 2019 (com a coordenação).
- Se o registro do fim de um upload tus falhar (raro: o próprio desvio para a entrada falhou), `incoming/<id>` fica sem linha
  e a expiração do tus não o limpa (upload completo). Falta registrar na inicialização os arquivos de `incoming/` sem linha.
- `listTitles` faz uma consulta e dois `stat` por título (até 200 por página); trocar por uma consulta com `ROW_NUMBER()`
  se pesar.
- A mídia aceita `sources.path` absoluto; `returnSourceToIncoming` só devolve caminhos relativos a `DATA_DIR`. Importa só se a
  migração do legado gravar caminho absoluto.
