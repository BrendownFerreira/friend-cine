# Mídia: decisões e ajustes

Código em `apps/api/src/media/` e `apps/api/src/jobs/`. Desenho: `docs/design/2026-12-05-friend-cine-3-design.md` §7.

Princípio: **no máximo uma geração, sempre a partir do original; copiar quando der.**

## Fluxo de uma fonte

```mermaid
sequenceDiagram
  participant C as Catálogo
  participant M as MediaService
  participant Q as JobQueue (tabela jobs)
  participant F as FFmpeg
  C->>M: sourceAdded(sourceId)
  M->>Q: probe (io, prioridade 10)
  Q->>F: ffprobe
  F-->>M: streams → sources + audio_tracks + subtitle_tracks
  M->>Q: video (io se cópia, senão gpu/cpu) · audio × N (cpu) · subtitle × N (cpu) · thumbnails (cpu) · preview
  Q->>F: um processo por job, -progress pipe:1
  F-->>Q: fps, ETA → jobs:progress / jobs:changed (namespace /jobs)
  Note over M: master.m3u8 montado por requisição com versões ready e faixas enabled
```

## Decisão de vídeo (`plan.ts`)

| Fonte | Versão `original` | Recurso |
|---|---|---|
| H.264 8-bit 4:2:0, perfil Baseline/Main/High, SDR | `-c:v copy` para HLS | io |
| HEVC/AV1/VP9, H.264 10-bit ou 4:4:4 | H.264 na resolução da fonte; com NVENC, decodifica e escala na GPU (`-hwaccel cuda` + `scale_cuda`) | gpu |
| HDR (PQ/HLG) | `zscale` + `tonemap=hable` na CPU, codificação no hardware | gpu |
| Sem hardware | `libx264 -preset slow -crf 18` | cpu |

- Falha do pipeline na GPU refaz o job com decodificação/escala na CPU (codificação continua no hardware).
- Posições geradas só abaixo da fonte (`generatableSlots`), escala sem distorção e lados pares, `-cq` 20 (1080p) a 23 (360p).
- **Quadros-chave alinhados**: com a original copiada, as geradas usam `-force_key_frames source` e GOP enorme, então só existem os quadros-chave da fonte e o HLS corta os segmentos nos mesmos instantes (provado em `pipeline.test.ts`). Com a original gerada, todas usam `expr:gte(t,n_forced*2)` (2 s).
- Codificador: teste real de 0,2 s na ordem NVENC → QSV → AMF (Windows) / VideoToolbox (macOS) / NVENC → QSV → VAAPI (Linux) → libx264. `HW_ENCODER=nvenc|qsv|amf|videotoolbox|vaapi|cpu` força sem testar. Só o perfil NVENC foi medido; os demais estão em `encoder.ts` com valores de documentação.

## Áudio, legendas, miniaturas

- Áudio: AAC-LC até 6 canais é copiado; o resto vira AAC 2.0 192 kb/s ou 5.1 384 kb/s. Uma rendição HLS por faixa, guardada uma vez por fonte.
- Legendas de texto → `subs/<id>.vtt` + `subs/<id>.m3u8` (playlist de um segmento, exigida pelo HLS). PGS/VobSub/DVB ficam `unsupported`.
- Sprite: `-skip_frame nokey` + `fps=1/10`, 240 px, folhas 10×10, `thumbs.vtt` com `#xywh`, em `thumbs-<ms>/`.
- Prévia: 8 trechos de 1,5 s entre 10% e 85%, 854×480 no máximo, sem áudio, pelo codificador detectado, em `preview-<ms>.mp4`.
- Pôster de reserva: filtro `thumbnail` perto de 20% da duração, em `poster-<ms>.jpg`.
- **Carimbo no nome**: `<ms>` é a hora da geração; `thumbs-` e `poster-` (mesmo job) dividem um carimbo e `preview-` tem outro. Refazer grava arquivos com nome novo, atualiza os caminhos no banco e apaga os anteriores. A URL muda a cada refação, então navegador e Cloudflare não servem a versão velha (o `max-age=86400` das imagens deixa de atrapalhar). Não há `?v=` nas URLs. Fontes já geradas mantêm os nomes antigos (`thumbs/`, `poster.jpg`, `preview.mp4`) até alguém refazer.

## Idioma, legenda enviada e refazer miniaturas

Desenho: `docs/design/2026-12-07-faixas-idioma-legendas-design.md`.

| Rota | O quê |
|---|---|
| `PATCH /api/v1/audio-tracks/:id`, `PATCH /api/v1/subtitle-tracks/:id` | além de `enabled`, `isDefault`, `label` (e `forced` na legenda), aceitam `language`: 2 ou 3 letras com região opcional (`pt-BR`, `es-419`), canonizado; código inválido → 400 |
| `POST /api/v1/sources/:id/subtitles` | corpo JSON `{ filename, language, label, content }` (`.srt` ou `.vtt`, até 2 MB de texto; `bodyLimit` 3 MB). SRT vira WebVTT no servidor; sem falas reconhecíveis → 400. Responde `SubtitleTrack`, nascida ligada, sem Padrão e sem Forçada |
| `DELETE /api/v1/subtitle-tracks/:id` | só legenda enviada (`streamIndex` nulo); embutida → 409. Apaga a linha e os arquivos |
| `POST /api/v1/sources/:id/refresh-thumbnails` | enfileira `thumbnails` (com pôster) e `preview` da fonte, prioridade manual. 409 se a fonte ainda não foi analisada ou se já há job de miniaturas/prévia ativo; responde os jobs |

- **Legenda enviada** = linha de `subtitle_tracks` com `stream_index` nulo (migração `0003_legendas_enviadas`). Os arquivos ficam em `media/<playable>/legendas/<nome>.vtt` e `.m3u8`, fora da pasta da fonte, para a troca do original não os levar. O probe não a apaga, e a troca do original a recria na fonte nova.
- **Idioma, servidor**: o probe grava `pob` e `pt-BR` como `pt-BR` e `pt`/`por` como `por`. O PATCH guarda o código como veio (só a região é canonizada: `pt-br` vira `pt-BR`; `pt` continua `pt`). Faixas antigas não são migradas.
- **Idioma, tela**: ao trocar o idioma, a tela preenche o rótulo só se ele estiver vazio (`languageChanger`). Numa rajada de trocas (setas no seletor), a decisão "vazio?" vale a do começo da rajada, e o rótulo final é o nome do último idioma; o servidor não toca no rótulo.
- **Regra de reserva da legenda (`buildMaster`, `hls.ts`)**: a legenda marcada como Padrão sempre vence. Sem nenhuma marcada, o servidor escolhe o `DEFAULT=YES` pelo idioma do áudio inicial (o Padrão, senão a original, senão a primeira):
  - áudio não português: a legenda portuguesa completa (preferindo `pt-BR`, depois `pt`/`por`, depois `pt-PT`); sem completa, a forçada portuguesa;
  - áudio português, `und` ou sem faixa de áudio: só a forçada portuguesa, se houver; nenhuma completa.
  - Empate entre legendas do mesmo rank: a primeira da lista. `AUTOSELECT` segue o `DEFAULT`.
  - O player web liga só a legenda `default` (`initialSubtitle`). O Chromecast recebe o mesmo master; não conferido em aparelho.
- **Marca de padrão do arquivo**: o áudio segue o MKV (`isDefault` = original = faixa marcada). A legenda marcada no arquivo não vira Padrão; só o dono marca. Vale só para análises novas: o que já está no banco fica como está.

## Pastas

Tudo sob `DATA_DIR/media/<playable>/<source>/`, só com ids inteiros e slots do enum (idioma e título de faixa nunca viram caminho). O banco guarda caminhos relativos; a API só expõe URLs `/media/...` e os masters `/api/v1/playables/:id/master.m3u8` e `/api/v1/playables/:id/sources/:sourceId/master.m3u8`.

Cache do estático: `.m3u8`/`.vtt` `no-cache`; segmentos, init, imagens e prévia `max-age=86400`. CORS aberto (`*`) só em master e `/media` (leitura), para o Chromecast.

## Fila (`jobs/queue.ts`)

- Recursos: `gpu` 1, `cpu` `max(2, núcleos/4)`, `io` 1. Ordem `priority DESC, id ASC` (original, faixas e miniaturas = 10; posições ativadas = 0).
- Ao iniciar: `running` → `queued`; o PID gravado é encerrado **só se ainda for ffmpeg/ffprobe** (o SO reaproveita PIDs).
- Ao encerrar (`onClose` do Fastify e `exit` do processo): mata a árvore (`taskkill /T /F` no Windows, grupo de processos no Unix) e devolve os jobs para `queued`.
- Antes de apagar: `media.cancelFor({ playableIds, sourceIds })` (gancho `beforeDeleteMedia`) só cancela os jobs e espera os processos; quem apaga a mídia derivada é o catálogo, depois do commit.

## Integração (para quem registra o plugin)

```ts
const media = createMedia({ db, config, log: app.log });
await app.register(mediaPlugin, { media });
// catálogo: media.sourceAdded(sourceId, { reactivate }) · await media.cancelFor({ playableIds, sourceIds })
// health: media.encoder
```

## Medidas (2026-12-05, RTX 3060, FFmpeg 8.1, NVENC detectado)

Fonte: filme de 2 h 37 min, MKV 3,86 GB, H.264 High 1920×800 + E-AC-3 5.1 (PT-BR) + AAC 5.1 (inglês) + 3 SRT.

| Job | Recurso | Tempo | Resultado |
|---|---|---|---|
| probe | io | 0,6 s | 2 áudios, 3 legendas |
| vídeo original (cópia) | io | 13–20 s | 2,66 GB, 2,25 Mb/s média, 1528 segmentos |
| áudio PT-BR (E-AC-3 → AAC 5.1 384k) | cpu | 420–448 s | gargalo da preparação (encoder AAC do FFmpeg é de uma thread) |
| áudio inglês (AAC-LC, cópia) | cpu | 11–17 s | |
| 3 legendas → WebVTT | cpu | 3–14 s cada | |
| miniaturas + pôster | cpu | 32 s | sprite 2,7 MB |
| prévia | gpu | 3–6 s | 1,0 MB |
| 720p gerado (NVENC, com teto) | gpu | 362 s | 2,06 GB, 1,74 Mb/s (sem teto: 3,5 GB, maior que a original) |

Espaço da preparação automática: 3,57 GB (vídeo copiado + áudios + legendas + miniaturas) ≈ 0,92× a fonte.

## Pendências conhecidas

- **Alinhamento em pontos raros**: no filme acima, 1515 de 1528 segmentos do 720p batem com a cópia; em 6 pontos o NVENC põe IDR num I-frame que a cópia não usa como corte (o segmento seguinte realinha). Correção possível: gerar só depois da original pronta e forçar os quadros-chave nos instantes de corte da playlist copiada.
- **Áudio E-AC-3/DTS → AAC** leva ~7 min por faixa num filme de 2 h 30; roda em paralelo com o vídeo, mas é o que mais demora na preparação.
- Perfis QSV/AMF/VideoToolbox/VAAPI sem medição em aparelho real.
- **Chromecast e legenda padrão**: `cast.ts` manda só a URL do master, sem `activeTrackIds`. Nunca foi visto num aparelho se o Default Media Receiver liga sozinho a legenda `DEFAULT=YES`; se não ligar, mandar `activeTrackIds`.
- **Fora do escopo, por decisão do dono: gravar nome e idioma dentro do arquivo de vídeo.** Hoje só o banco guarda. Opções medidas se voltar: `mkvpropedit` (no lugar, só MKV, altera o arquivo real do dono via hard link; MKVToolNix não está instalado) ou `ffmpeg -c copy` (reescreve, quebra o hard link e duplica o espaço).
- Ajuste de sincronia da legenda enviada; legenda `.ass`/`.ssa`.

## Quando dá para assistir

Uma fonte só ganha `masterUrl` (e o master responde) quando tem uma versão `ready` com HLS gravado e o áudio dela está resolvido: alguma faixa de áudio ligada e pronta, ou nenhuma faixa ligada ainda na fila ou convertendo. Filme sem áudio, com todas as faixas desligadas ou com todas as ligadas falhas toca sem som, como antes. O que não acontece mais é liberar a versão copiada em segundos enquanto o áudio recodifica (E-AC-3, AC-3 e DTS levam minutos): o player lê o master uma vez só, e quem entrasse ficaria mudo até recarregar. A condição mora em `WATCHABLE_VERSION` (`apps/api/src/media/service.ts`); a sala (`rooms/video.ts`) e as listas do catálogo (`originalState`, em `catalog/titles.ts`, que mostra a versão como em preparo) usam a mesma regra, e a página do título mostra "Áudio em preparo".

Falha ou cancelamento de vídeo, áudio ou legenda apaga a saída parcial do job (`video/<slot>`, `audio/<id>`, `subs/<id>.vtt` e `.m3u8`), salvo quando a linha do banco ainda aponta para aquela pasta (versão refeita por cima da que esteve pronta): aí a pasta fica até o próximo "tentar de novo" ou até apagar o título.
