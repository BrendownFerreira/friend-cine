# Mídia: decisões e ajustes

Código em `apps/api/src/media/` e `apps/api/src/jobs/`. Desenho: `docs/design/2026-12-05-friend-cine-3-design.md` §7. O vídeo pronto é entregue pelo servidor de mídia (`apps/media`); a API só o assina e repassa (`apps/api/src/mediaserver/`): ver [A mídia sai pelo servidor em Go](#a-mídia-sai-pelo-servidor-em-go).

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
  Note over M: master.m3u8 montado por requisição com versões ready e faixas enabled, com o token do link nas linhas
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

Tudo sob `DATA_DIR/media/<playable>/<source>/`, só com ids inteiros e slots do enum (idioma e título de faixa nunca viram caminho). O banco guarda caminhos relativos; a API só expõe links assinados `/s/<token>/<playable>/...` (ver [A mídia sai pelo servidor em Go](#a-mídia-sai-pelo-servidor-em-go)) e os masters `/api/v1/playables/:id/master.m3u8?t=<token>` e `/api/v1/playables/:id/sources/:sourceId/master.m3u8?t=<token>`.

Os arquivos saem pelo servidor de mídia, que responde com CORS `*` (para o Chromecast); o master, montado pela API, também. As regras de cache de cada tipo de arquivo são as do servidor de mídia (`apps/media`), não mais as da API: pedaços, áudio, imagens e prévia saem `private, max-age=86400` (a resposta vem de um link assinado por sessão, então cache compartilhado, como o da Cloudflare, não a guarda; o do navegador sim), e as listas `.m3u8` e as legendas `.vtt` saem `no-cache`.

## A mídia sai pelo servidor em Go

O vídeo pronto não sai mais da API. Os arquivos de `DATA_DIR/media/` são lidos e entregues pelo servidor de mídia (`apps/media`, serviço `friend-cine-media`), que só responde a quem apresenta um link assinado. A API continua dona do que muda: converte e grava na pasta, monta os dois `master.m3u8`, assina os links, repassa o pedido ao servidor de mídia e o avisa quando uma sessão acaba. Desenho: `docs/design/2026-12-09-midia-pelo-servidor-go-design.md`. Instalação das duas peças: [instalação](instalacao.md#servidor-de-mídia-a-segunda-peça).

### Como o vídeo chega

1. A pessoa abre o vídeo com a sessão dela. A API devolve o detalhe do vídeo com os endereços já assinados: `masterUrl` (o master, sempre relativo à API: `/api/v1/playables/<p>[/sources/<s>]/master.m3u8?t=<token>`) e, no formato `/s/<token>/<playable>/<caminho>`, `thumbsUrl`, a prévia, o pôster de quadro e as legendas.
2. O player (hls.js) lê o master, e as linhas dele apontam `/s/<o mesmo token>/...`: pedaços, áudio, legenda e sprites das miniaturas saem desses endereços, que o navegador resolve na mesma origem do site.
3. Cada pedido `/s/*` chega à API, que confere o token (token ruim nem chega ao Go), o repassa ao endereço interno do servidor de mídia (`MEDIA_URL`) e devolve a resposta em fluxo. O Go confere o token de novo (com as revogações) e é quem lê o disco.
4. Sem sessão ninguém recebe um link, e sem link válido nada sai. O pedido de `/s/*` não leva cookie, de propósito: é o que mantém o Chromecast tocando.

### O link

- Formato: `/s/<token>/<playable>/<caminho>`, contrato v1 de `apps/media/contrato/token.md` (a API assina em `apps/api/src/mediaserver/token.ts`, conferido contra os vetores do Go). O token cobre o vídeo inteiro (prefixo `<playable>/`), é só de leitura e leva o id da linha da sessão que o pediu, nunca o token do cookie. Não prende endereço IP: a TV pede de outro endereço que o navegador.
- Validade: no mínimo `MEDIA_LINK_TTL_S` (padrão 21600 s, 6 h; aceita de 60 s até 2 584 500 s, que é 30 dias menos 2 h 5 min, e a API não sobe com valor fora disso) a partir do pedido, arredondada para cima até a hora cheia, então com o padrão vale de 6 a 7 horas. Na mesma hora a pessoa recebe o mesmo link, o que deixa o cache do navegador trabalhar. Exemplo: às 12h00 o link vence às 18h00; às 12h00min01, às 19h00.
- Origem: com `MEDIA_PUBLIC_URL` vazio, o link é relativo (`/s/...`) e a API repassa; preenchido, vira absoluto nesse endereço e o navegador fala direto com o Go. É a base do endereço próprio do Go, que ainda pede a segurança listada no desenho.
- Sem as variáveis `MEDIA_*` a API sobe e o site funciona, mas todo `/s/*` e todo master com token que a própria API assinou respondem 503 `MEDIA_UNAVAILABLE` (os links saem com uma chave descartável, só na memória), e a saúde diz `unconfigured`.
- Renovação: pausa maior que a validade, ou link vencido por qualquer motivo, dá 403 no pedido seguinte. O player relê o detalhe do vídeo, troca os links e retoma na mesma posição, uma vez; o segundo 403 seguido vira o erro de hoje. No Safari com HLS nativo o player não vê o status do pedido: não há renovação automática nem a frase do servidor fora do ar, só o erro genérico (recarregar a página resolve).

### Master e Chromecast

Os dois `master.m3u8` continuam montados pela API, a cada pedido, a partir do banco. Sem cookie, o pedido leva `?t=<token>`: a API confere o token com o prefixo do vídeo pedido e responde 403 `FORBIDDEN` ("Link de vídeo inválido ou vencido") sem token ou com token que não confere, e isso antes de olhar o servidor de mídia (token ruim é 403 mesmo com o Go fora); com token bom e o Go fora, 503 `MEDIA_UNAVAILABLE`. A resposta nunca traz o token. O token também tem de ser de uma sessão viva: o master consulta o banco e recusa sessão encerrada, vencida, apagada ou de conta desligada, e token sem sessão (como o da sonda) não abre nada pela API.

O Chromecast recebe o master em endereço absoluto, na origem da aba, com o `?t=`; as linhas relativas do master herdam essa origem, e o Go manda CORS `*`. A TV não renova o link: passada a validade, é transmitir de novo. A conferência num aparelho de verdade está no [roteiro do Chromecast](instalacao.md#conferência-com-o-chromecast).

### O repasse de `/s/*`

- Só `GET` (e o `HEAD` que o Fastify expõe), público: a conferência é o token, não o cookie. O caminho é validado como chegou, sem decodificar: `/s/<token>/<segmentos>` com letras, dígitos, `-`, `_` e `.` (segmento não começa por ponto); com `%`, barra invertida, `:` ou fora desse formato, 404 sem chamar o Go. Token que não confere: 403 em texto (`proibido`), sem chamar o Go. Vão ao Go o método, o caminho e os cabeçalhos `Range`, `If-Range`, `If-None-Match`, `If-Modified-Since` e `Accept-Encoding` (cookie e `Authorization` nunca vão). Voltam só `Content-Type`, `Content-Length`, `Content-Range`, `Content-Encoding`, `Accept-Ranges`, `ETag`, `Last-Modified`, `Cache-Control`, `Vary` e os dois de CORS (`Access-Control-Allow-Origin`, `Access-Control-Expose-Headers`).
- O corpo passa em fluxo, sem guardar o arquivo; se o navegador fecha antes do fim, o pedido ao Go fecha junto. Usa `node:http` com conexões reaproveitadas, sem dependência nova.
- **Limites** (`PROXY_LIMITS` em `apps/api/src/mediaserver/proxy.ts`), porque todo repasse chega ao Go de `127.0.0.1` e uma sessão que abre conexões e não lê encheria o Go para todos: 16 repasses ao mesmo tempo por sessão (o 17º recebe 429 com `Retry-After: 1`; o hls.js pede uns 4 a 6 por vez, e duas abas cabem); 32 por conta, somando todas as sessões dela (o mesmo 429; são dois aparelhos no teto); 200 no total (acima disso, 503 `MEDIA_UNAVAILABLE` "O servidor de vídeo está ocupado" com `Retry-After: 5`); corte do repasse, dos dois lados, quando andam menos de 16 KiB para o navegador numa janela de 30 s, com a primeira janela de carência (uns 4,4 kbit/s por pedido: rede ruim de verdade passa, quem goteja para segurar a vaga não); sessão que o banco não conhece recebe 403 sem chegar ao Go; e 10 s para o Go começar a responder. O token é conferido antes de qualquer um destes limites e de qualquer consulta ao Go.
- Só quem nem chegou a conectar ao Go (conexão recusada, endereço inalcançável) marca o portão como `down`. Prazo estourado, corte, ou o Go cheio que aceita e fecha a conexão respondem 503 sem derrubar o portão para todos.
- No player, o 429 cai no caminho dos erros de rede comuns: tenta de novo até 3 vezes seguidas, com espera de 1, 2 e 3 s (o contador zera quando um pedaço chega), e depois mostra o erro. Só o 403 renova o link e só o 503 espera os 15 s do servidor fora do ar.
- O teto `MEDIA_MAX_CONN_POR_IP` da peça tem de ficar acima de 200: o limite total da API recusa antes de o Go encher.
- Os bytes passam pelo Node enquanto `MEDIA_PUBLIC_URL` estiver vazio. O custo está no [roteiro de medida](#roteiro-de-medida-o-go-direto-e-pela-api).

### Se o servidor de mídia cai

Sem reserva: a API não serve vídeo por conta própria. Com o Go fora do ar, `/s/*` e os masters respondem 503 `MEDIA_UNAVAILABLE` ("O servidor de vídeo está fora do ar"); o player mostra essa frase no lugar do erro genérico e tenta de novo a cada 15 s, retomando na mesma posição.

A API acompanha o Go pelo canal de controle (o "portão"): confere na subida, a cada 10 s (com prazo de 2 s) e na hora em que chega um pedido com o estado diferente de `up`. O estado sai em `GET /api/v1/health`, no campo `mediaServer`:

| Estado | Quer dizer |
|---|---|
| `up` | o Go respondeu e lista o id da chave que a API usa |
| `down` | o Go não respondeu, ou o repasse perdeu a conexão |
| `unknown` | ainda não houve a primeira conferência |
| `unconfigured` | as variáveis `MEDIA_*` não foram preenchidas |
| `key_mismatch` | o Go não lista o `MEDIA_SIGNING_KEY_ID` da API: os dois `.env` não combinam |
| `dir_mismatch` | a API não lê `MEDIA_DIR`; é a conferência que garante a mesma pasta. Só quando `MEDIA_URL` aponta para `127.0.0.1`, `localhost` ou `[::1]` e só ao passar a `up` (não a cada 10 s): a API grava um arquivo de sonda em `DATA_DIR/media/sonda/`, pede-o pelo Go com um link de 60 s e o apaga; se não voltar com o mesmo conteúdo, as duas peças enxergam pastas diferentes. Com o Go em outra máquina não há conferência |

### Revogação

Quem perde a sessão perde o vídeo, não só ao fim de 7 horas. Todo fim de sessão revoga: sair, encerrar o aparelho (pela conta ou pelo admin), desligar a conta, trocar a senha, e repor ou redefinir a senha. Nesses pontos a API passa a recusar o token da sessão (no repasse e no master) e a marca no Go (`POST /controle/revogar`), e o próximo pedido com um link dela recebe 403. O prazo da revogação é a maior validade que um link da sessão pode ter, o fim do link do instante do encerramento (a hora cheia depois de agora + `MEDIA_LINK_TTL_S`) mais 1 h de folga, porque um pedido que já passou pela conferência da sessão pode assinar um instante depois, na hora seguinte. O que o player já tem no buffer (até 60 s) ainda toca; a TV da pessoa para do mesmo jeito. Sessão que só vence por tempo não revoga nada: o link dela vale até vencer, e só o master a recusa.

O Go guarda as revogações só na memória e esquece num reinício. A fila é o banco: a cada conferência do portão (10 s) a API lê as sessões encerradas cujo link ainda pode valer (`revokedAt` dentro de `MEDIA_LINK_TTL_S` + 2 h) e atualiza a lista de recusa dela; encerrada por outro processo (como `npm run admin:repor`), a sessão vale como revogada na API em até 10 s e o Go é avisado nessa conferência. O reinício do Go é detectado pelo campo `arranque` da saúde dele: a API trata como nova passagem para `up` e reenvia todas as revogações antes de repassar qualquer pedido (quem pede vídeo nesse meio tempo espera a conferência). Revogação devida que não chegou ao Go (ele fora do ar ou a chamada falhou) fica guardada, tira o portão de `up` e vai primeiro na conferência seguinte: nada é repassado antes de o Go saber de todas.

### Log

O log de pedidos da API registra o endereço de cada pedido, e o token iria junto: a API troca o segmento depois de `/s/` e o valor de `t=` por `***` antes de gravar (`/s/***/12/...`). A troca vale em qualquer grafia do endereço: o token que aparece em outro lugar do caminho (`//s/`, `/./s/`, `/s//`, `/%73/`), reconhecido pela forma, e o parâmetro `t` escrito como `;t=`, `t[]=` ou `t%5B%5D=` também saem como `***` (`redactMediaToken`, `apps/api/src/mediaserver/links.ts`). Token e segredos não aparecem em resposta de erro nem na Atividade (a Atividade guarda a legenda e o pôster sem link).

### Limites que continuam

- **O instalador do Windows fica fora desta frente.** `scripts/windows/iniciar.ps1` sobe só a API, então uma instalação pelo Windows fica sem vídeo até o servidor de mídia entrar nesses scripts. No desenvolvimento, `npm run dev:media`.
- **A API ainda grava na pasta de mídia.** A conversão com FFmpeg, a medida das playlists e o apagar acontecem na API, em `DATA_DIR/media`; o Go só lê. As duas peças ficam na mesma máquina até a frente do trabalhador em Go (ver [backlog](backlog.md)).
- **Sem restrição por conta.** Qualquer sessão viva recebe link de qualquer vídeo: o token cobre o vídeo, e quem pode ver o quê (além de ter conta) não é conferido aqui.
- **O link vale por si.** Quem recebe um link copiado o usa até vencer ou até a sessão de quem o pediu ser revogada; o token vai no endereço e não prende IP. É o que faz o Chromecast tocar, sem cookie e de outro endereço.
- **Uma sessão encerrada por outro processo leva até 10 s para valer** (`npm run admin:repor` roda fora do serviço): é o intervalo da conferência que lê o banco. Encerrada pela própria API, vale na hora, na API, e vai ao Go na mesma chamada.
- **O Go esquece as revogações ao reiniciar**, mas a API o detecta e reenvia tudo antes de repassar (ver [Revogação](#revogação)); a janela é a da conferência, sem vídeo passando.
- **O buffer do player** (até 60 s) toca depois da revogação.
- **A TV não renova o link:** passada a validade (6 a 7 horas com o padrão), é transmitir de novo.
- **Safari com HLS nativo não renova o link** nem mostra a frase do servidor fora do ar (ver [Renovação](#o-link)).
- **Limites do repasse e teto do Go.** 16 por sessão, 32 por conta e 200 no total (ver [O repasse](#o-repasse-de-s)); 7 contas combinadas ainda enchem o total, e isso não está fechado. Todos chegam ao Go de `127.0.0.1`, então o `MEDIA_MAX_CONN_POR_IP` dele (256 de fábrica, 4096 no modelo) é um teto geral e tem de ficar acima de 200; as métricas de bytes ficam por sessão, não por endereço.
- **Trocar o segredo de assinatura derruba os links abertos.** A troca sem queda, o aquecimento automático quando a sala começa e o endereço próprio do Go estão no [backlog](backlog.md).

### Roteiro de medida: o Go direto e pela API

Responde quanto custa passar os bytes pelo Node. Nada daqui roda sozinho nem toca na produção. Usa a ferramenta `friend-cine-carga` de `apps/media` e os quatro cenários (A, B, C e D) da linha de base de `apps/media/docs/medidas.md`, contra o servidor de mídia direto e contra a API que o repassa, na mesma máquina e na mesma passada (cada cenário nos dois alvos, um logo depois do outro, para dividirem o estado da máquina). Feche antes o que for pesado; a ferramenta avisa `ClienteSaturado` quando o próprio cliente atrasa.

A API sobe numa pasta temporária, com banco SQLite descartável, e **nunca com o `.env` da raiz**: ele aponta para o banco de produção e a API migra ao iniciar. Por isso as variáveis vão no ambiente de um terminal novo e a API roda com `node` direto (o `npm start` carrega o `.env` da raiz). Confira antes que o terminal não herda `DB_*` (`Get-ChildItem Env:DB_*` vazio).

```powershell
# 0. ferramenta e mídia de mentira, numa pasta fora do repositório (a API serve DATA_DIR\media)
$base = "$env:TEMP\carga-api"
New-Item -ItemType Directory -Force "$base\data\media" | Out-Null
Push-Location apps\media; go build -o "$base\fcc.exe" ./cmd/friend-cine-carga; Pop-Location
& "$base\fcc.exe" gerar -pasta "$base\data\media" -semente 1 -pedacos 1528

# 1. segredos só desta medida, gerados agora e jogados fora no fim (a mesma chave vai no -chave da ferramenta)
$k = -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
$t = -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })

# 2. terminal 1: o servidor de mídia, a partir de apps\media
$env:MEDIA_DIR = "$base\data\media"; $env:MEDIA_LISTEN = "127.0.0.1:4100"; $env:MEDIA_CONTROL_LISTEN = "127.0.0.1:4101"
$env:MEDIA_SIGNING_KEY = $k; $env:MEDIA_CONTROL_TOKEN = $t; $env:MEDIA_MAX_CONN_POR_IP = "4096"
go run ./cmd/friend-cine-media

# 3. terminal 2: a API, a partir da raiz, depois de npm run build (mesmos $k e $t, definidos neste terminal também)
$env:PORT = "4300"; $env:DATA_DIR = "$base\data"; $env:DB_FILE = "$base\data\medida.db"
$env:MEDIA_URL = "http://127.0.0.1:4100"; $env:MEDIA_CONTROL_URL = "http://127.0.0.1:4101"
$env:MEDIA_SIGNING_KEY = $k; $env:MEDIA_CONTROL_TOKEN = $t
node apps/api/dist/index.js
Invoke-RestMethod http://127.0.0.1:4300/api/v1/health    # mediaServer deve ser "up"
```

```powershell
# 4. terminal 3: medir ($base, $k e $t do passo 0 e 1, definidos neste terminal também)
$f = "$base\fcc.exe"
function Medir($nome, $argumentos) {
  foreach ($alvo in @('direto=http://127.0.0.1:4100', 'api=http://127.0.0.1:4300')) {
    $rotulo, $url = $alvo -split '=', 2
    & $f rodar -json -base $url -chave $k @argumentos | Out-File -Encoding utf8 "$base\$nome-$rotulo.json"
  }
}
Medir 'A' @('-pessoas','10','-pedacos','150')
Medir 'B' @('-pessoas','100','-pedacos','60')
Medir 'C' @('-salas','5','-pessoas','40','-pedacos','60','-salto','10','-lentos','20','-entrada','5s')   # cerca de 20 min por alvo
Medir 'D' @('-pessoas','50','-pedacos','10','-tempo-real')

# D de novo com o aquecimento do cache do Go (vale para os dois alvos: o cache é dele)
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4101/controle/aquecer -Headers @{ Authorization = "Bearer $t" } -ContentType 'application/json' -Body '{"prefixo":"1/"}'
Start-Sleep 10
Medir 'D-aquecido' @('-pessoas','50','-pedacos','10','-tempo-real')
```

A ferramenta monta `<base>/s/<token>/1/1/video/index.m3u8` (a playlist padrão), então pela API o pedido é `/s/<token>/...` repassado ao Go, sem cookie. Como ler:

- Antes de cada cenário, uma rodada curta (`-pessoas 1 -pedacos 1`) tem de dar zero erros nos dois alvos. Erro `403`: a chave do `-chave` não é a `MEDIA_SIGNING_KEY` do Go; `503`: o portão da API não está em `up` (veja `mediaServer` na saúde).
- Compare, por cenário, o Go direto com a API (pedidos/s, vazão e TTFB mediana, p95 e p99), e os dois com a linha de base de `apps/media/docs/medidas.md`. Durante B, anote o uso de CPU e de memória do processo `node` (`Get-Process node`).
- Anote as métricas do Go no fim (`GET /controle/metricas` com o `Authorization: Bearer $t`): recusas devem ser zero.
- Registre a diferença como custo do repasse. O desenho só pede que na LAN não fique mais lento que antes; esta medida dá o número, e quem decide se basta é o dono.
- Ao fim: pare os três terminais com Ctrl+C e apague `$base`. Os dois segredos só existiam nestes terminais.

Resultados (a preencher por quem rodar; anote a data, a máquina e a versão, de `git rev-parse --short HEAD`):

| Cenário | Alvo | Pedidos/s | Vazão | TTFB mediana / p95 / p99 | Erros | Cliente saturado |
|---|---|---|---|---|---|---|
| A | Go direto | — | — | — | — | — |
| A | pela API | — | — | — | — | — |
| B | Go direto | — | — | — | — | — |
| B | pela API | — | — | — | — | — |
| C | Go direto | — | — | — | — | — |
| C | pela API | — | — | — | — | — |
| D | Go direto | — | — | — | — | — |
| D | pela API | — | — | — | — | — |
| D aquecido | Go direto | — | — | — | — | — |
| D aquecido | pela API | — | — | — | — | — |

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
