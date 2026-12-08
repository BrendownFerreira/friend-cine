# Servidor de mídia em Go (`apps/media`): base, leitura e controle

Primeira frente da separação das peças descrita em `docs/backlog.md` ("Trabalhadores distribuídos e
separação das peças"). Estado: aprovado pelo dono em 2026-12-08.
É uma peça para o futuro: nada do projeto atual muda nem passa a usá-la por enquanto.

## Por quê

Hoje a API em Node autoriza e também serve cada pedaço de vídeo. O backlog decidiu tirar os arquivos da
API: um servidor em Go, dentro do monorepo, que serve vídeo e imagens com link assinado, e que a API
orquestra. Esta frente constrói a base dele isolada, para avançar enquanto o resto do projeto segue.

## Objetivos

- Um binário único e estático (`friend-cine-media`) que serve a árvore `DATA_DIR/media/` como ela é hoje,
  sem mudar nomes nem pastas.
- Link assinado conferido sem banco e sem chamar a API.
- Canal de controle para a API orquestrar: saúde, métricas, chaves, revogação, aquecimento, encerramento.
- Desempenho medido, não suposto: ferramenta de carga e benchmarks no repositório, com números no
  documento da peça.
- Boas práticas desde o primeiro commit: testes, log estruturado, configuração validada, encerramento
  limpo, documentação própria em `apps/media/`.

## Fora desta frente

- Qualquer mudança em `apps/api`, `apps/web`, `packages/`, `scripts/`, no `.env` da raiz ou na pasta de
  dados real. A API continua servindo `/media` até a frente da troca.
- Receber envios dos trabalhadores e verificar o que chega (depende do protocolo dos trabalhadores).
- O lado da API: assinar links, subir e vigiar o processo, instalar como serviço.
- HTTP/3 e TLS próprio (em produção ele fica atrás do mesmo proxy de hoje).
- Mover a pasta de dados.

## O que faria desta frente um fracasso

- Servir um arquivo fora da pasta de mídia, ou sem assinatura válida.
- Segredo ou link assinado aparecendo em log, métrica ou resposta de erro.
- Ser mais lento que a API atual servindo o mesmo arquivo.
- Exigir mudança no player ou no formato das pastas para funcionar.

## Caminhos considerados

1. **Processo próprio, orquestrado pela API por um canal de controle (escolhido).** O servidor de mídia
   roda sozinho em qualquer máquina. A API manda nele por HTTP numa porta de controle com token. No modo
   "tudo junto", a mesma API também pode iniciá-lo como processo filho e reiniciá-lo; para isso o binário
   aceita o modo vigiado (encerra quando o pai some). Cobre "tudo orquestrado pela API" e a topologia livre
   do backlog.
2. **Sempre filho da API.** Mais simples, mas prende o servidor de mídia à máquina da API.
3. **Biblioteca Go embutida num único executável com o trabalhador.** Menos binários, mas mistura quem
   serve com quem processa, e o backlog quer as peças separáveis.

Dependências: só a biblioteca padrão do Go (escolha de quem desenhou; o dono deixou o "como" em aberto).
Ela cobre HTTP/1.1 e HTTP/2, envio de arquivo pelo kernel sem cópia na memória do processo, HMAC e log
estruturado.

## Como funciona

### Duas portas

| Porta | Quem fala | Padrão | O quê |
|---|---|---|---|
| pública | navegador, Chromecast, trabalhador (leitura) | `0.0.0.0:4100` | arquivos, só com link assinado |
| controle | API | `127.0.0.1:4101` | orquestração, com `Authorization: Bearer <token de controle>` |

### Link assinado

O token vai no caminho, não na query: `/<s>/<token>/<caminho relativo a DATA_DIR/media>`.

- As playlists HLS apontam os pedaços por caminho relativo, então todos herdam o token da playlist sem
  reescrever nada. Um link serve o filme inteiro.
- Token = `base64url(carga) + "." + base64url(HMAC-SHA256(carga, chave))`.
- Carga (JSON compacto): `v` (versão, 1), `k` (id da chave), `e` (validade, segundos Unix), `p` (prefixo
  autorizado, por exemplo `12/` para o playable 12), `s` (id de sessão, opcional, para revogar e medir) e
  `m` (modo: `r` nesta frente; `w` fica reservado para os envios).
- Conferência: assinatura em tempo constante, validade, prefixo cobre o caminho pedido, sessão não
  revogada. Falha responde 403 com corpo fixo, sem dizer qual checagem falhou.
- Duas chaves ativas ao mesmo tempo (atual e anterior), para a API trocar o segredo sem derrubar quem
  assiste.
- Cache: quem assina arredonda a validade (por exemplo, para a hora cheia), assim a mesma sala gera o
  mesmo endereço e o navegador reaproveita o cache. Isso fica registrado no contrato para a frente da API.
- O repositório ganha vetores de teste do token (`apps/media/contrato/vetores.json`), para o assinador em
  TypeScript da API ser conferido contra o Go quando existir.

### Servir

- Confinamento à pasta de mídia por `os.Root`: o sistema operacional recusa qualquer caminho que saia
  dela, inclusive por link simbólico. Além disso, só extensões conhecidas (`.m3u8`, `.m4s`, `.ts`, `.mp4`,
  `.vtt`, `.jpg`, `.webp`, `.png`) e nenhuma listagem de pasta.
- `Range`, `If-None-Match`, `If-Modified-Since` e `HEAD`. ETag de tamanho e data de modificação.
- Mesmos cabeçalhos de hoje: playlists e legendas `no-cache`; pedaços, imagens e prévia com cache de um
  dia; CORS aberto só para leitura.
- Arquivo grande sai pelo envio de arquivo do kernel. Arquivo pequeno (playlist, legenda, até 256 KiB)
  fica num cache em memória com teto configurável, já com ETag e versão gzip prontos.

### Desempenho (o foco)

Uma sala sincronizada faz todo mundo pedir o mesmo pedaço no mesmo segundo. O desenho parte disso:

- **Token conferido uma vez.** Cache do resultado por token; os milhares de pedidos seguintes com o mesmo
  token não refazem o HMAC nem o JSON.
- **Arquivo aberto uma vez.** Cache de descritores e de metadados dos pedaços quentes, com pedidos
  simultâneos do mesmo arquivo compartilhando a mesma abertura.
- **Pedaço seguinte adiantado.** Ao servir o pedaço N, o servidor pede ao sistema para ler o N+1 do disco
  (leitura antecipada), porque é o que a sala inteira vai pedir em seguida. Liga e desliga por
  configuração, e só fica se a medição mostrar ganho.
- **Aquecimento a pedido da API.** `POST /controle/aquecer` com um prefixo: a API avisa "a sala vai
  começar o playable 12" e o servidor já carrega playlists e os primeiros pedaços no cache do sistema.
- **Sem alocação por pedido no caminho quente**, conferido por benchmark com contagem de alocações.
- **Limites que protegem o processo:** tempo máximo de cabeçalho e de ociosidade, teto de conexões
  simultâneas por IP, sem teto no tempo de envio do corpo (um filme pode demorar).

Limite de banda por sala e estatística por pessoa ficam de fora, mas o id de sessão no token já deixa a
porta aberta: as métricas contam bytes por sessão.

### Canal de controle

| Rota | O quê |
|---|---|
| `GET /controle/saude` | versão, tempo no ar, espaço livre no disco, pasta de mídia acessível |
| `GET /controle/metricas` | contadores e histogramas em JSON; `?formato=prometheus` em texto |
| `PUT /controle/chaves` | define a chave atual e a anterior (troca de segredo sem queda) |
| `POST /controle/revogar` | invalida um id de sessão até a validade dele |
| `POST /controle/aquecer` | carrega um prefixo no cache |
| `POST /controle/encerrar` | para de aceitar conexões novas, termina as em curso e sai |

Métricas: pedidos por status, bytes enviados (total e por sessão), conexões abertas, tempo até o primeiro
byte, acertos dos caches, recusas de assinatura por motivo (o motivo aparece só aqui, nunca na resposta).

### Configuração e operação

- `apps/media/.env.example` só com o que ele lê: `MEDIA_DIR`, `MEDIA_LISTEN`, `MEDIA_CONTROL_LISTEN`,
  `MEDIA_SIGNING_KEY` (obrigatória, mínimo de 32 bytes), `MEDIA_CONTROL_TOKEN` (obrigatório), tetos de
  cache e de conexões. Sem senha de banco: ele nunca fala com o banco.
- Falta de valor obrigatório impede a subida com mensagem clara. Controle fora de `127.0.0.1` sem token
  forte também.
- Log em JSON (`log/slog`). Nunca registra token, chave nem o caminho com token: registra id da chave, id
  de sessão e caminho relativo.
- Modo vigiado (`--vigiado`): encerra limpo quando a entrada padrão fecha, para a API poder ser o pai.
- Sinais: encerramento limpo com prazo.
- Binário estático (`CGO_ENABLED=0`) para Linux e Windows, com a versão gravada na compilação.

### Pastas

```
apps/media/
├── go.mod
├── .env.example
├── README.md               como compilar, rodar, medir
├── cmd/
│   ├── friend-cine-media/  o servidor
│   └── friend-cine-carga/  ferramenta de carga
├── contrato/               formato do token e vetores de teste
├── docs/                   decisões e medidas da peça
└── internal/
    ├── config/             leitura e validação do .env
    ├── assinatura/         token: emitir (para teste e carga) e conferir
    ├── servir/             arquivos, caches, leitura antecipada
    ├── controle/           rotas da API
    ├── metricas/           contadores e histogramas
    └── carga/              simulador de salas e gerador de mídia de mentira
```

### Medição

- `friend-cine-carga` gera uma árvore de mídia de mentira (playlists reais, pedaços de bytes aleatórios,
  sem FFmpeg) e simula N pessoas na mesma sala: playlist, depois pedaços em sequência, em tempo real ou no
  máximo. Relata vazão, tempo até o primeiro byte (mediana e percentil 99) e erros.
- Benchmarks de Go para o caminho quente (conferir token, servir pedaço pequeno e grande), com alocações.
- Comparação com a API atual servindo o mesmo arquivo, medida numa cópia local, e os números entram em
  `apps/media/docs/medidas.md` com a máquina e a data.

## Fica para quem constrói

- Estrutura interna dos caches (tamanhos padrão saem da medição).
- Nomes de métricas e formato exato do JSON de saúde.
- Baldes dos histogramas.

## Frentes seguintes (não aprovadas aqui)

1. API: assinar links, master com endereço do servidor de mídia, subir e vigiar o processo, `.env` por peça.
2. Envios retomáveis com link de escrita e verificação do que chega.
3. Instalação e serviço da peça; troca em produção.
