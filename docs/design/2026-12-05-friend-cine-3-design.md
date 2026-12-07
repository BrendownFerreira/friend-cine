# Friend Cine 3 — Desenho

Data: 2026-12-05 · Status: rascunho para aprovação

## 1. Intenção

Friend Cine vira um **acervo pessoal**: um catálogo de filmes, séries e animes, cada um com seus arquivos e versões, e salas para assistir junto com amigos em sincronia. Roda na máquina do dono (Windows, RTX 3060) e é acessado pela rede local ou por um domínio que o próprio dono expõe. Não há login: é uso pessoal e de amigos.

O motivo da reescrita, medido no código atual:

- **Perda de qualidade por conversão em cadeia.** Original H.264 → master HEVC (9,3 GB, maior que o original de 3,9 GB) → H.264 web a 3 Mbps gerado *a partir do master*. Duas gerações de perda sobre uma fonte que o navegador já tocaria sem conversão.
- **Cópias desnecessárias.** Um original de 3,9 GB virou ~19 GB (master + MP4 + mobile + um MP4 inteiro por idioma). `storage/` tem 34 GB para dois filmes.
- **Tudo é gerado automaticamente**, sem o dono escolher o que precisa.
- **Sem catálogo**: a biblioteca é uma lista de nomes de arquivo; dois sistemas de storage concorrentes; estado só em memória; fila que se perde ao reiniciar e deixa FFmpeg órfão travando arquivos.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Qualidade máxima: a versão padrão tem a qualidade do original (sem recodificar o vídeo quando ele já é compatível).
- Nada é gerado sem pedido, exceto a versão padrão e as faixas extraídas do original.
- Catálogo por título (filme, série, anime, outro) com metadados do TMDB, temporadas e episódios.
- Áudios e legendas como numa plataforma de streaming: trocar na hora, ligar/desligar, padrão, forçada.
- Sala com sincronia confiável: relógio do servidor, correção suave de atraso, pausa coletiva quando alguém carrega.
- Histórico de toda alteração (quem, quando, antes/depois).
- Miniaturas como streaming: prévia animada ao passar o mouse no pôster/episódio e pré-visualização ao arrastar a barra do player.
- Instalar e iniciar com um clique no Windows, Linux e macOS.
- Processamento rápido e robusto: GPU para vídeo, CPU para áudio/legenda, fila persistente que sobrevive a reinício.

**Não-objetivos (agora)**
- Login, permissões, multiusuário com contas.
- Túnel/exposição na internet (fica com quem hospeda; o projeto só escuta numa porta).
- Docker obrigatório, servidor de banco separado, microsserviços.
- Envio de áudio/legenda avulsos (fase futura, o modelo já comporta).
- OCR de legendas em imagem (PGS/VobSub).

**Anti-objetivos (seria falha mesmo funcionando)**
- Qualquer versão padrão com qualidade visivelmente inferior ao original.
- Ocupar disco com cópias que ninguém pediu.
- Um amigo ver o vídeo dessincronizado sem perceber, ou a sala travar porque alguém saiu.
- Processo de conversão que sobrevive ao servidor e trava arquivo.

## 3. Restrições

- Roda em Windows, Linux e macOS. A máquina de referência é Windows 11, Node 24, FFmpeg 8.1 (build gyan.dev) com `h264_nvenc`, `hevc_nvenc`, `av1_nvenc`, `scale_cuda`, `hwupload_cuda`, `zscale`, `tonemap` (conferido em 2026-12-05). RTX 3060, 16 threads de CPU.
- Uma porta só em produção (hoje 4000); funciona por `localhost`, IP da LAN e pelo domínio do dono atrás de proxy reverso (HTTPS terminado fora do app).
- Arquivos de 2–10 GB, enviados pelo navegador ou colados numa pasta.
- Idioma de interface, logs e mensagens: português.
- Uso iniciado por scripts de um clique, sem conhecimento técnico de quem abre: `instalar.bat`/`iniciar.bat` (chamam `.ps1`) no Windows, `instalar.sh`/`iniciar.sh` no Linux e macOS. O instalar **instala o que faltar** (Node LTS e FFmpeg: winget no Windows, brew no macOS, apt/dnf/pacman no Linux), roda `npm ci` e o build.
- Aparelhos que precisam tocar: PC/notebook (Chrome, Edge, Firefox, Safari), Android, iPhone/iPad (Safari), navegador de Smart TV e Chromecast (ver §11).

## 4. Abordagens consideradas

| | Abordagem | Troca | Decisão |
|---|---|---|---|
| A | Manter Astro + Express, reorganizar com ilhas Svelte | Aproveita o que existe; dois modelos no front; sem contrato tipado entre front e API | Descartada |
| **B** | **Monorepo: `apps/api` (Fastify) + `apps/web` (SvelteKit SPA) + `packages/shared` (contratos Zod)** | Esqueleto inicial a montar; contrato tipado único, partes independentes, uma porta em produção | **Escolhida pelo dono** |
| C | Framework único front+back (SvelteKit/Next) | Um projeto só; Socket em tempo real e FFmpeg de horas encaixam mal | Descartada |

Motivo da B: quase tudo é aplicativo (editor, player, sala, fila), o contrato no `shared` faz a API e o front quebrarem na compilação em vez de no navegador, e as partes podem ser construídas em paralelo.

## 5. Estrutura e stack

```
friend-cine/
  apps/api/          Fastify 5 + TypeScript · SQLite · fila de mídia · Socket.io · TMDB · uploads
  apps/web/          SvelteKit (adapter-static, modo SPA) · player sobre hls.js
  packages/shared/   schemas Zod, tipos, eventos de socket, códigos de erro
  data/              (gitignored) banco, mídia, importar/ — ver §8
  instalar.bat  iniciar.bat
  docs/
```

- **npm workspaces**, TypeScript `strict` em tudo, ESM.
- **API**: Fastify 5, `fastify-type-provider-zod` (validação de entrada e saída com os schemas do `shared`), `@fastify/static` (serve `apps/web/build` em produção), `@fastify/swagger` (OpenAPI gerado). Socket.io acoplado ao servidor HTTP do Fastify.
- **Banco**: SQLite em arquivo (`data/friend-cine.db`) via `better-sqlite3`, WAL ligado, migrações SQL versionadas em `apps/api/migrations/`. *Chamada do construtor*: query builder (Kysely) ou SQL direto com tipos gerados; ORM pesado fica fora.
- **Uploads grandes**: protocolo tus (retomável, em pedaços) — `@tus/server` + `@tus/file-store` no servidor, `tus-js-client` no navegador. Upload de 5 GB que cai no meio continua de onde parou.
- **Web**: SvelteKit + Svelte 5, `adapter-static` com fallback SPA, `hls.js` para o player, cliente `socket.io-client`. CSS: *chamada do construtor junto com a direção de design* (ver §12).
- **Qualidade**: ESLint + Prettier, Vitest (shared e API), Playwright para um roteiro de fumaça do front (catálogo → título → sala). `npm run check` roda tipos + lint + testes.
- **Logs**: `pino` (logger nativo do Fastify), arquivo rotativo em `data/logs/`. Winston sai.

Em desenvolvimento: `npm run dev` sobe API (tsx watch) e web (Vite) com proxy dos prefixos do backend (`/api`, `/media`, `/images`, `/uploads`, `/socket.io`, os `BACKEND_PREFIXES` do `shared`) para a API. Em produção: `npm run build` e `node apps/api/dist/index.js` serve tudo numa porta.

## 6. Modelo de domínio

```
Title (filme | série | anime | outro)
 ├─ (série/anime) Season ─ Episode
 └─ Playable  = o filme, ou um episódio  ← o que se assiste
     ├─ Source (original | custom de uma posição)   arquivo enviado, nunca alterado
     │    ├─ AudioTrack     (extraída da fonte)
     │    └─ SubtitleTrack  (extraída da fonte)
     └─ Version (posição: original | 2160p | 1080p | 720p | 360p)
```

Tabelas (SQLite; colunas principais, ids inteiros, `created_at/updated_at` em todas):

- `titles`: `kind`, `name`, `original_name`, `year`, `overview`, `poster_path`, `backdrop_path`, `genres` (JSON), `tmdb_id`, `tmdb_kind`, `runtime`.
- `seasons`: `title_id`, `number`, `name`, `overview`, `poster_path`.
- `episodes`: `season_id`, `number`, `name`, `overview`, `still_path`, `air_date`.
- `playables`: `title_id`, `episode_id` (nulo para filme). Único por (título, episódio).
- `sources`: `playable_id`, `role` (`original` | `custom`), `slot` (nulo para original), `path`, `size`, `probe` (JSON do ffprobe), `duration`, `video_codec`, `width`, `height`, `pix_fmt`, `hdr` (bool). Únicos parciais: uma `original` por playable; uma `custom` por (playable, posição).
- `versions`: `playable_id`, `slot`, `state` (`off` | `queued` | `processing` | `ready` | `failed`), `origin` (`passthrough` | `generated` | `custom`), `source_id`, `codec`, `width`, `height`, `bitrate`, `hls_dir`, `error`. Gatilhos: `source_id` só pode apontar para fonte do mesmo playable; apagar a fonte deixa a versão `off`, sem `origin`, `hls_dir` nem `source_id`.
- `audio_tracks`: `source_id`, `stream_index`, `language`, `label`, `codec`, `channels`, `is_original` (bool), `enabled`, `is_default`, `rendition_dir`, `state`.
- `subtitle_tracks`: `source_id`, `stream_index`, `language`, `label`, `format`, `forced`, `enabled`, `is_default`, `supported` (false para PGS/VobSub), `vtt_path`, `state`.
- `jobs`: `kind`, `resource` (`gpu` | `cpu` | `io`), `state`, `progress`, `fps`, `eta`, `payload` (JSON), `error`, `pid`, `attempts`, `started_at`, `finished_at`, `target_type` (`source` | `version` | `audio_track` | `subtitle_track`), `target_id`, `playable_id` (nulo se o playable foi apagado; `ON DELETE SET NULL`). `progress` entre 0 e 1.
- `activity`: `at`, `actor` (apelido), `entity` (`title` | `season` | `episode` | `playable` | `source` | `version` | `audio_track` | `subtitle_track` | `job` | `incoming` | `room`), `entity_id`, `action` (`create` | `update` | `delete` | `classify` | `discard` | `upload` | `replace` | `activate` | `deactivate` | `cancel` | `retry`), `before` (JSON), `after` (JSON), `summary`. `entity` e `action` são enums no `shared` e têm CHECK no banco.
- `incoming_files`: `path` (único), `original_name`, `size`, `suggested_kind`, `suggestion` (JSON, obrigatório).

Regras:

- **Versão `original`** de cada Playable é criada e preparada automaticamente ao chegar a fonte original. As demais posições existem como `off`.
- Ativar uma posição **gera a partir da fonte original**, só com resolução **menor ou igual** à da fonte. Posições acima da fonte só aceitam **arquivo próprio** (vira `Source role=custom slot=X`, e a versão passa a `origin=custom`).
- Versões geradas compartilham as faixas de áudio e legenda da fonte original (mesma linha do tempo). Versão custom tem as faixas extraídas do próprio arquivo e **um master próprio** (pode ser outro corte ou outra duração). Trocar para uma versão custom recarrega o player; na sala, se a duração diferir da original em mais de 2 s, o player avisa que a sincronia pode ficar errada. *(Decisão do desenho.)*
- A fonte original de um Playable **pode ser substituída** (ex.: trocar um arquivo ruim pelo bom): os derivados da antiga (cópia HLS, faixas, versões geradas, miniaturas) são descartados e refeitos, com registro na atividade. As posições que estavam ativas continuam ativas e são regeradas. Trocar a original = apagar e inserir a nova fonte na mesma transação (o único parcial impede duas). *(Decisão do desenho.)*
- **Áudio "original"** = a faixa marcada como padrão no arquivo; sem marca, a primeira. As demais aparecem como extraídas. O dono pode trocar qual é a padrão da sala e desligar faixas.
- Apagar Title/Playable/Source apaga em cascata a mídia derivada. **Sem órfãos:** com `deleteOriginals=false` (padrão), os arquivos das fontes (original e custom) não são apagados: a mesma operação cria uma linha em `incoming_files` por fonte, com o mesmo `path`, na mesma transação, e eles voltam para a entrada para serem classificados de novo. Com `deleteOriginals=true` (confirmação explícita na interface) os arquivos também são apagados.
- **Caminhos e URLs:** o banco guarda caminhos **relativos** (a `DATA_DIR/media` ou `DATA_DIR/images`). A API só expõe **URLs** que começam por `MEDIA_PREFIX` (`/media`) ou `IMAGES_PREFIX` (`/images`), ou `null` (`posterUrl`, `backdropUrl`, `stillUrl`, `vttUrl`, `previewUrl`, `thumbsUrl`); pastas internas (`hls_dir`, `rendition_dir`) e caminho absoluto nunca saem. As colunas continuam `*_path`/`*_dir`.

## 7. Pipeline de mídia

Princípio: **uma geração no máximo, sempre a partir do original; copiar sempre que der.**

### 7.1 Ao chegar uma fonte (upload, pasta importar/ ou custom)

1. `ffprobe` completo → grava `sources.probe` e preenche `audio_tracks` / `subtitle_tracks` (estado `queued`).
2. Detecta HDR (`color_transfer` = `smpte2084` ou `arib-std-b67`, primárias `bt2020`).
3. Enfileira: preparar vídeo da versão (`original` ou a posição custom), cada faixa de áudio, cada legenda suportada, e o sprite de miniaturas.

### 7.2 Vídeo — decisão por fonte

| Fonte | Versão `original` | Recurso |
|---|---|---|
| H.264 8-bit 4:2:0 (perfil ≤ High) | **Cópia** para HLS (`-c:v copy`) | io |
| HEVC / AV1 / VP9, 8-bit SDR | H.264 NVENC na resolução da fonte, alta qualidade | gpu |
| Qualquer 10-bit SDR | H.264 NVENC 8-bit 4:2:0 | gpu |
| HDR (PQ/HLG) | H.264 SDR com tone-mapping (`zscale` + `tonemap=hable`) | cpu+gpu |
| Sem codificador de hardware | `libx264 -preset slow -crf 18` | cpu |

**Codificador de hardware** detectado ao iniciar, com teste real de codificação (não só a lista de encoders), na ordem: NVENC (NVIDIA, Windows/Linux) → QSV (Intel) → AMF (AMD, Windows) → VideoToolbox (macOS) → VAAPI (Linux) → `libx264`. Cada um tem seu perfil de qualidade equivalente em `apps/api` (os parâmetros abaixo são os do NVENC, a referência). Pode ser forçado por `HW_ENCODER=auto|nvenc|qsv|amf|videotoolbox|vaapi|cpu`.

Perfil NVENC (versão `original` e posições geradas), conferido nas opções do `h264_nvenc` do build instalado: `-c:v h264_nvenc -preset p6 -tune hq -rc vbr -cq 19 -b:v 0 -spatial-aq 1 -temporal-aq 1 -rc-lookahead 32 -bf 3 -b_ref_mode middle -profile:v high -pix_fmt yuv420p`, Quadros-chave **alinhados entre todas as versões da mesma fonte**: quando a `original` é cópia, as versões geradas usam `-force_key_frames` com os instantes dos quadros-chave da fonte (lidos no probe), para o player trocar de qualidade sozinho sem engasgo; quando a `original` também é gerada, todas usam GOP fixo de 2 s (`-g` = 2×fps, `-forced-idr 1`). Posições menores: mesmo perfil com `-cq` de 20 (1080p) a 23 (360p).

Pipeline inteiro na GPU quando a fonte é decodificável pela 3060 e não é HDR: `-hwaccel cuda -hwaccel_output_format cuda` + `scale_cuda=W:H:force_original_aspect_ratio=decrease` — decodificar, escalar e codificar sem passar pela CPU. Fallback automático para decodificação/escala na CPU se a combinação falhar.

Escala sempre cabe na caixa da posição sem distorcer (`force_original_aspect_ratio=decrease`, lados pares). Caixas: 2160p 3840×2160, 1080p 1920×1080, 720p 1280×720, 360p 640×360.

### 7.3 Áudio (CPU, em paralelo com o vídeo)

- AAC-LC com até 6 canais → **cópia**.
- Demais (E-AC-3, AC-3, DTS, TrueHD, FLAC, Opus, MP3…) → AAC: 2 canais a 192 kb/s; fontes surround → AAC 5.1 a 384 kb/s.
- Cada faixa vira uma rendição HLS **separada**, armazenada uma vez por fonte e referenciada por todas as versões dessa fonte (nunca duplicar vídeo por idioma).

### 7.4 Legendas (CPU)

- Texto (SRT, ASS/SSA, mov_text, WebVTT) → WebVTT. ASS perde estilo (registrar no rótulo).
- Imagem (PGS, VobSub, DVB) → `supported=false`, listada como "não suportada" no editor.
- Forçada vem da flag do arquivo; o Padrão da legenda não (nasce desmarcado, só o dono marca; vale para análises novas, ver `docs/midia.md`). Ambas podem ser editadas.

### 7.5 Empacotamento

HLS com segmentos fMP4 (CMAF), alvo de 6 s:

```
data/media/<playable>/<source>/
  audio/<track>/index.m3u8 + init.mp4 + seg-*.m4s
  subs/<track>.vtt
  video/<slot>/index.m3u8 + init.mp4 + seg-*.m4s
  master.m3u8   (gerado na hora pela API a partir do banco)
  thumbs-<ms>/sprite-*.jpg + thumbs.vtt   (miniaturas para pré-visualizar ao arrastar a barra)
  preview-<ms>.mp4   (prévia animada para passar o mouse)
  poster-<ms>.jpg    (quadro representativo, usado quando não há imagem do TMDB)
  (<ms> = carimbo de tempo da geração: refazer troca o nome e apaga o anterior; ver docs/midia.md)
```

**Um master por fonte**: a fonte original agrupa a versão `original` e as geradas; cada fonte custom tem o seu.

O `master.m3u8` não é arquivo fixo: a API o monta por requisição com as versões `ready` e faixas `enabled`, com `EXT-X-MEDIA TYPE=AUDIO` (grupo único) e `TYPE=SUBTITLES`. Ligar/desligar uma faixa ou ativar uma versão aparece no player sem regerar nada.

Espaço esperado: original + ~1× (cópia segmentada) + só o que for ativado.

### 7.6 Miniaturas e prévia (geradas automaticamente, são leves)

- **Sprite da barra**: um quadro a cada 10 s, 240 px de largura, em folhas de 10×10, com `thumbs.vtt` apontando as coordenadas. O player mostra ao passar ou arrastar na barra.
- **Prévia ao passar o mouse**: 8 trechos de 1,5 s espalhados entre 10% e 85% da duração, unidos num MP4 H.264 480p sem áudio (~1–2 MB), pelo codificador de hardware. Toca em loop no pôster/episódio do catálogo após ~400 ms com o mouse em cima; no celular, ao manter o dedo.
- **Pôster de reserva**: quadro em ~20% da duração, evitando quadros pretos (`thumbnail` do FFmpeg).
- **Regra do pôster na lista:** `listTitles` responde `TitleListItem` (o título mais `previewUrl`). O `posterUrl` do título cai no pôster de reserva do playable quando não há imagem do TMDB (sem TMDB ou modo manual). Os itens de `listEpisodes` trazem `previewUrl` e `posterUrl` (pôster de reserva do playable); `PlayableDetail.sources[]` traz `masterUrl`, `thumbsUrl` (o `.vtt` do sprite) e `previewUrl`.

### 7.7 Fila

- Persistida na tabela `jobs`. Ao iniciar, jobs `running` voltam a `queued` e o PID gravado é encerrado se ainda existir (substitui a varredura atual de FFmpeg órfão).
- Escalonador por recurso: `gpu` 1 por vez por padrão (configurável, a 3060 aceita várias sessões NVENC, mas o ganho é pequeno e a qualidade/tempo por job piora), `cpu` até `max(2, núcleos/4)`, `io` 1 (disco).
- Prioridade: versão `original` e faixas de um Playable antes das posições ativadas manualmente.
- Progresso por `-progress pipe:1` do FFmpeg (out_time, fps, speed), não por parsing de stderr; ETA calculado; transmitido pelo socket `jobs:progress` e lido no polling.
- Processos filhos rastreados; encerrar o servidor (sinais + `beforeExit`) mata a árvore (`taskkill /T /F` no Windows).
- Apagar título, playable ou fonte primeiro **cancela os jobs do playable** (`jobs.playable_id`) e **espera o processo terminar** antes de remover pastas e arquivos; só então apaga.
- Cancelar e tentar de novo pela interface. Falha guarda o fim do stderr em `jobs.error`.

### 7.8 Entrada de arquivos

- **Upload** pelo navegador via tus, para `data/incoming/`, depois movido para `data/originals/`.
- **Pasta `data/importar/`** (atalho `importar/` na raiz mantido): varredura na inicialização e periódica, só pega arquivo com tamanho estável e não travado.
- Ao entrar (qualquer via), o arquivo fica **pendente de classificação**: o front mostra a sugestão (título pelo nome, temporada/episódio por `S01E03`, `1x03`, ` - 03`, ano entre parênteses) e o dono confirma ou corrige antes do processamento começar. A sugestão de título já consulta o TMDB.

## 8. Armazenamento

```
data/                 (gitignored, caminho configurável por DATA_DIR)
  friend-cine.db
  originals/<playable>/<source>.<ext>
  media/…             (§7.5)
  incoming/           (tus)
  importar/           (pasta de entrada)
  images/             (pôsteres e fundos baixados do TMDB, cache local)
  logs/
```

Um só sistema de armazenamento, um só caminho por arquivo, sem hard links nem symlinks.

## 9. API

REST em `/api/v1`, entradas e saídas validadas pelos schemas do `shared`, OpenAPI em `/api/docs`. Erros num formato único (`{ error: { code, message, details } }`, códigos no `shared`: `VALIDATION`, `NOT_FOUND`, `FORBIDDEN` (403), `CONFLICT`, `PAYLOAD_TOO_LARGE` (413), `UNSUPPORTED_MEDIA` (415), `TMDB_UNAVAILABLE`, `INTERNAL`). O servidor lê o apelido com `requireActor` (ausente ou inválido → 400 "Informe seu apelido"). Toda rota que muda estado recebe o apelido no cabeçalho `X-Actor` e grava em `activity` na mesma transação.

Recursos principais:

- `titles` (CRUD, filtros por tipo, gênero, busca, ordenação), `titles/:id/seasons`, `seasons/:id/episodes`.
- `tmdb/search`, `tmdb/:kind/:id` (proxy com cache; chave em `TMDB_API_KEY`; sem chave → modo manual).
- `incoming` (arquivos pendentes de classificação), `incoming/:id/classify`.
- `playables/:id` (versões, faixas, fontes), `playables/:id/versions/:slot/activate | deactivate`, `…/versions/:slot/upload` (custom).
- `audio-tracks/:id`, `subtitle-tracks/:id` (PATCH: enabled, is_default, forced, label).
- `jobs` (lista, cancelar, tentar de novo), `activity` (lista paginada, filtros).
- `rooms` (listar, criar, encerrar).
- Caminhos do backend (`/api`, `/media`, `/images`, `/uploads`, `/socket.io`, constantes `BACKEND_PREFIXES` do `shared`): o prefixo inteiro responde 404 em JSON quando não existe; qualquer outro caminho (inclusive `/apiario`) é o SPA. O proxy do dev usa a mesma lista.
- Mídia: `/media/...` estático com `Accept-Ranges` e cache adequado para segmentos; `/api/v1/playables/:id/master.m3u8` dinâmico.

## 10. Sala

Estado da sala em memória no servidor (salas são efêmeras); a criação da sala aponta um Playable.

**Relógio**: ao entrar, o cliente faz 5 pings (`time:ping`/`time:pong`) e estima a diferença entre o seu relógio e o do servidor (menor RTT vence). Refaz a cada 30 s.

**Estado autoritativo** no servidor: `{ playing, position, at (hora do servidor), rate }`. Posição atual = `position + (agora - at) × rate` se tocando.

**Ações** (`room:play`, `room:pause`, `room:seek`): qualquer participante envia; o servidor aplica, carimba a hora e transmite `room:state` a todos (inclusive quem enviou).

**Correção de atraso** no cliente, a cada 500 ms:
- |erro| < 0,25 s: nada.
- 0,25–2 s: `playbackRate` 0,95 ou 1,05 até zerar.
- \> 2 s: salto direto.

**Espera coletiva**: cliente avisa `room:buffering` / `room:ready`. Se alguém trava com a sala tocando, o servidor pausa e mostra "esperando <apelido>"; retoma quando todos estão prontos, ou após 15 s sem resposta da pessoa (ela some da espera).

**Entrar no meio**: recebe o estado e salta direto para a posição atual.

**Por pessoa** (não sincroniza): versão/qualidade, faixa de áudio, legenda, volume. Qualidade em **Auto** por padrão, **preferindo sempre a mais alta** (decisão do dono): começa na versão mais alta pronta da fonte, sem limitar ao tamanho da tela, e só desce quando o buffer à frente está acabando de fato (perto de esvaziar, não por estimativa de banda); volta a subir assim que o buffer se recupera. Pode ser fixada à mão. Assim um amigo com internet fraca cai para 720p se essa posição estiver ativada, em vez de travar a sala. *(Decisão do desenho.)*

Chat: últimas 100 mensagens em memória; validação e limite por pessoa (rate limit) no servidor. Todos os eventos e cargas tipados no `shared` e validados no servidor.

## 11. Telas

Direção visual nova, decidida na implementação (a antiga usava Inter e gradientes roxos, genéricos demais).

1. **Catálogo** — grade de pôsteres, filtros por tipo/gênero/ano, busca, "continuar de onde parou" fica para depois.
2. **Título** — fundo, sinopse, elenco resumido; filme: botão assistir junto; série: temporadas e episódios com estado de cada um.
3. **Editor do título** — metadados (buscar no TMDB / editar), e por Playable: posições de versão (estado, ativar, enviar arquivo, cancelar), áudios (original/extraído, ligar, padrão), legendas (ligar, padrão, forçada, não suportada), fontes e informações técnicas.
4. **Entrada** — enviar arquivos (arrastar vários), pendentes de classificação com sugestão editável e confirmação em lote.
5. **Fila** — jobs por recurso (GPU/CPU/disco), progresso, fps, ETA, cancelar/tentar de novo.
6. **Atividade** — linha do tempo com filtros e antes/depois.
7. **Salas** — lista das salas abertas e criar sala a partir de um título/episódio.
8. **Sala** — player próprio sobre hls.js (play/pause, barra com pré-visualização por sprite, volume, áudio, legenda, qualidade, tela cheia, atalhos de teclado, gestos no celular), indicador de sincronia, quem está na sala, "esperando fulano", chat recolhível. Responsivo de celular a TV.
9. **Apelido** — pedido uma vez, guardado no navegador, editável.

**Aparelhos e player:**
- PC e Android: hls.js sobre MSE, player e sincronia completos.
- iPhone/iPad: hls.js sobre ManagedMediaSource (iOS 17.1+); em versões antigas, HLS nativo do Safari com sincronia por salto e controles nativos em tela cheia.
- Smart TV (navegador): melhor esforço com o mesmo player (MSE onde houver; senão HLS nativo); layout de "10 pés" com navegação por setas do controle remoto.
- Chromecast: botão Cast no player (Cast Web Sender + Default Media Receiver, que toca HLS). Quem transmite controla o receptor, e o aparelho dessa pessoa segue a sala e repassa play/pause/posição ao Chromecast.

## 12. Deixado para o construtor (com as decisões já tomadas aqui como limites)

- Kysely ou SQL direto; organização interna dos módulos da API.
- Biblioteca de CSS e o sistema de design, definidos na implementação das telas.
- Formato exato das mensagens de log e do OpenAPI.
- Thresholds finos de sincronia, desde que respeitem §10.

## 13. Migração e limpeza

- **Dados atuais** (decisão do dono): Drácula é removido. Jogos Vorazes entra pelo original que está na raiz do projeto (`Jogos Vorazes A Cantiga dos Pássaros e das Serpentes 2023 1080p WEB-DL DUAL 5.1.mkv`, 3,9 GB: H.264 + áudio PT-BR e inglês + legendas); o master HEVC, os MP4s e todo o `storage/`/`public/videos` antigos são apagados depois que a nova importação estiver pronta e tocando.
- Sai: Astro, Tailwind 3/4 atual, Express, `video.js` via CDN, Winston, `compartilhar-internet.bat`, `dev/` (páginas de teste), `docs/` antigos (substituídos), scripts e storage legados, symlinks/hard links.
- Arquivos de configuração local de ferramentas saem do repositório e de todo o histórico, e as linhas de coautoria automática saem das mensagens de commit (decisão do dono). Eles continuam no disco de quem usa, ignorados pelo git (`.gitignore`). `docs/` do projeto fica.

## 14. Documentação

- `README.md`: o que é, requisitos (Node, FFmpeg com NVENC opcional), instalar/iniciar pelos `.bat`, uso.
- `docs/arquitetura.md`: este desenho resumido + diagrama.
- `docs/midia.md`: decisões de codec/GPU/CPU e como ajustar.
- `docs/desenvolvimento.md`: scripts, estrutura, testes, convenções, como adicionar rota/evento.
- `CONTRIBUTING.md` atualizado; API documentada pelo OpenAPI gerado.

## 15. Organização do trabalho

Fase 0, sequencial, nesta sessão: esqueleto do monorepo, `packages/shared` com todos os schemas e eventos, migração inicial do banco, scripts e CI local. É o contrato que libera o paralelo.

Depois, em sessões separadas e paralelas (cada uma no seu worktree/branch, tocando só sua pasta):

1. **API: catálogo** — banco, CRUD, TMDB, entrada/classificação, uploads tus, atividade.
2. **API: mídia** — probe, decisões, FFmpeg/NVENC, empacotamento HLS, fila persistente, master dinâmico.
3. **Sala** — servidor de sincronia + biblioteca cliente de sincronia (no `shared` ou `apps/web/lib`).
4. **Web: telas** — direção de design e telas contra o contrato do `shared` (com dados simulados até a API ficar pronta), player.
5. **Instaladores** — `instalar`/`iniciar` para Windows (`.bat` + `.ps1`), Linux e macOS (`.sh`).

### Donos das tabelas (quem grava e apaga)

| Tabela | Dono | Observação |
|---|---|---|
| titles, seasons, episodes, playables, incoming_files, activity | API catálogo | `activity` é gravada por qualquer rota que muda estado, sempre via `recordActivity` |
| sources | catálogo insere (classificar, upload concluído, troca de original); mídia preenche os campos do probe | |
| versions | catálogo cria as 5 linhas (original `queued`, demais `off`) ao criar a fonte original; mídia muda estado e campos; as rotas activate/deactivate são da mídia | |
| audio_tracks, subtitle_tracks, jobs | API mídia (inclusive as rotas PATCH de faixa e as de jobs) | |
| salas | Sala (memória) | |

### Migrações

Nome `NNN_<area>_<descricao>.sql`. Faixas reservadas: catálogo `010–019`, mídia `020–029`. Mudança em `packages/shared` ou na `001` durante o paralelo passa pela sessão coordenadora. O teste `db.test.ts` compara o total de `schema_migrations` com o número de arquivos `.sql` da pasta.

Depois que o player da parte 4 estiver pronto: **6. Aparelhos** — iPhone antigo (HLS nativo), layout de TV e Chromecast.

Fase final, nesta sessão: integração, migração dos dados, documentação, remoção do legado e limpeza do histórico do git (reescrita + envio forçado, só com confirmação do dono no momento).

## 16. Em aberto

Nada. Decisões do dono registradas nas seções acima; decisões do desenho marcadas como tais.
