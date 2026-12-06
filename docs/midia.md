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
- Sprite: `-skip_frame nokey` + `fps=1/10`, 240 px, folhas 10×10, `thumbs.vtt` com `#xywh`.
- Prévia: 8 trechos de 1,5 s entre 10% e 85%, 854×480 no máximo, sem áudio, pelo codificador detectado.
- Pôster de reserva: filtro `thumbnail` perto de 20% da duração.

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
