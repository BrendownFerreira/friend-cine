# Torrent na Entrada e reserva de disco

Trazer um filme por `.torrent` ou link magnético, direto no servidor, sem baixar no computador e subir de novo, e uma regra de disco que vale para tudo o que grava: envio, torrent e conversão. O desenho aprovado está em `docs/design/2026-12-07-torrent-na-entrada-design.md`; este documento descreve o que foi construído e fecha com o que difere do desenho, os limites conhecidos e o roteiro do deploy. Telas: [web-telas](web-telas.md#torrent-na-entrada). Contratos: `packages/shared` (`routes`, `TorrentSchema`). A Entrada em si: [API do catálogo](api-catalogo.md).

## Problema e objetivo

Para pôr um filme no Friend Cine era preciso ter o arquivo e enviá-lo pela Entrada, ou copiá-lo para `importar/`. Agora há uma terceira porta: mandar um `.torrent` ou colar um link magnético e deixar o servidor baixar. Antes de qualquer download a pessoa vê o que o torrent traz e escolhe os arquivos; baixado, o vídeo segue o caminho do envio (Entrada, classificar, converter).

Requisitos funcionais:

- Aceitar `.torrent` (até 10 MB) e link magnético (`magnet:?` com `xt=urn:btih:`; um magnet só com `xt=urn:btmh:`, sem `btih`, é recusado, e quando os dois vêm juntos o `btih` vale).
- Mostrar o conteúdo e deixar escolher antes de baixar. Por padrão vêm marcados os vídeos conhecidos (`VIDEO_EXT`) e as legendas (`.srt`, `.ass`, `.ssa`, `.vtt`); vídeo com `sample` no nome vem desmarcado.
- Entregar cada vídeo baixado à Entrada e ligar as legendas ao vídeo (par automático) ou guardá-las como soltas.
- Recusar qualquer gravação que passe da reserva de disco (10 GB, `DISK_RESERVE_GB`).

Não-requisitos: busca de torrents, semear, abrir porta no roteador, baixar o que não é vídeo nem legenda, outro cliente além do Transmission.

## Fluxo

```mermaid
sequenceDiagram
    actor P as Pessoa
    participant W as Entrada (web)
    participant A as API (TorrentService)
    participant T as Transmission (RPC, 127.0.0.1)
    participant D as Disco (DATA_DIR)

    P->>W: solta um .torrent ou cola um magnet
    alt arquivo .torrent
        W->>A: POST /torrents/file (base64)
        A->>A: lê o bencode, calcula o info hash, classifica os arquivos
        A->>D: torrents/id.torrent (0600)
        A-->>W: card em choosing
    else link magnético
        W->>A: POST /torrents/magnet
        A->>T: torrent-add (magnet sem ws/xs/as, limite de 1 KB/s)
        A-->>W: card em metadata
        loop a cada 2 s (poll)
            A->>T: torrent-get
        end
        T-->>A: metadados chegaram
        A->>T: torrent-stop
        A-->>W: card em choosing (torrents:changed)
    end
    P->>W: marca arquivos, Baixar
    W->>A: POST /torrents/id/start {fileIds, imdbId?}
    A->>A: disk.check(tamanho escolhido), senão 507
    A->>T: torrent-add com files-wanted (ou torrent-set + torrent-start)
    A-->>W: card em queued
    loop a cada 2 s, só com torrent em andamento
        A->>T: torrent-get
        A-->>W: torrents:progress (baixado, velocidade, pares, tempo)
    end
    T-->>A: completo
    A->>T: torrent-remove (mantém os arquivos)
    A->>D: cada vídeo escolhido vira uma linha da Entrada
    A-->>W: card em done, "n vídeos na Entrada"
    P->>W: classifica o vídeo (e as legendas)
    W->>A: POST /incoming/id/classify {subtitleFileIds}
    A->>D: move o vídeo para originals/, converte as legendas
    A->>D: apaga torrents/id quando nada mais espera nela
```

O progresso chega pelo canal de tempo real que a Fila já usa (namespace `/jobs`), nos eventos `torrents:progress` (estado, baixado, velocidade, pares, tempo restante) e `torrents:changed` (algo mudou; a tela recarrega o card).

### Estados do torrent

```mermaid
stateDiagram-v2
    [*] --> metadata: magnet
    [*] --> choosing: .torrent
    metadata --> choosing: metadados chegaram
    metadata --> failed: motor perdeu o torrent, erro ou arquivos demais
    choosing --> queued: Baixar
    choosing --> failed: .torrent sumiu do disco
    queued --> downloading: motor começou
    downloading --> queued: motor enfileirou
    queued --> paused: Pausar ou o motor parou o torrent
    downloading --> paused: Pausar ou o motor parou o torrent
    paused --> queued: Retomar ou o motor enfileirou
    paused --> downloading: o motor voltou a baixar
    paused --> delivering: concluído com o motor parado
    downloading --> delivering: download completo
    queued --> delivering: já estava completo
    delivering --> done: vídeos na Entrada
    delivering --> failed: arquivo ausente ou erro
    queued --> failed: erro do motor ou torrent perdido (o motor deixou de conhecê-lo)
    downloading --> failed: erro do motor ou torrent perdido
    paused --> failed: torrent perdido
    metadata --> canceled: Cancelar
    choosing --> canceled: Cancelar
    queued --> canceled: Cancelar
    downloading --> canceled: Cancelar
    paused --> canceled: Cancelar
    failed --> canceled: Cancelar
    done --> [*]: Dispensar
    canceled --> [*]: Dispensar
    failed --> [*]: Dispensar
```

| Estado | Significado | Ações permitidas |
|---|---|---|
| `metadata` | magnet: buscando o conteúdo | Cancelar |
| `choosing` | lista de arquivos pronta, esperando a escolha | Baixar, Cancelar |
| `queued` | escolhido, esperando vaga no motor (2 downloads ao mesmo tempo) | Pausar, Cancelar |
| `downloading` | baixando | Pausar, Cancelar |
| `paused` | pausado | Retomar, Cancelar |
| `delivering` | baixado, entregando os vídeos à Entrada (transitório, sem ação) | nenhuma |
| `done` | vídeos entregues | Dispensar |
| `failed` | erro, com mensagem | Dispensar (apaga o que já foi baixado); o card mostra só esta ação, com a frase "Dispensar apaga o que já foi baixado." A rota `cancel` também aceita `failed`, mas a tela não a oferece |
| `canceled` | cancelado, pasta apagada | Dispensar |

"Dispensar" não muda o estado: grava `dismissed_at` e o card some da lista para todos. Em `failed` também faz a limpeza do `cancel`: tira o torrent do motor (melhor esforço: falha do motor vira aviso no log), apaga `torrents/<id>/` e `torrents/<id>.torrent`, e as pastas saem do mesmo jeito se o motor falhar. Em `canceled` só apaga as duas pastas, porque o `cancel` já tirou o torrent do motor. Se OUTRA linha ativa tem o mesmo info hash (o torrent foi adicionado de novo depois de falhar), o torrent não é tirado do motor, porque o `remove` apagaria o novo; as pastas do `id` saem do mesmo jeito. Em `done` não apaga nada: os vídeos já são da Entrada. A linha nunca é apagada, porque liga arquivos, legendas soltas, limpeza da pasta e Atividade.

### O que a leitura do motor decide

A leitura do motor (`poll`) traduz o estado do Transmission para o do card:

- Só o `error` 3 do RPC (erro local do torrent, como disco cheio ou arquivo sem permissão) leva o card a `failed`. Aviso ou erro de rastreador (`error` 1 e 2) não derruba o torrent, que segue baixando. O texto do erro local sai com os caminhos absolutos trocados por `…` e com no máximo 200 caracteres.
- Torrent concluído vira `done`, mesmo que o Transmission o tenha parado: com `ratio-limit` 0 ele para o torrent ao concluir, e `status` 0 com `leftUntilDone` 0 e `sizeWhenDone` maior que 0 é concluído (vai para `delivering`). Sem essa regra o card ficaria "Pausado" a 100%. Torrent parado com bytes faltando continua `paused`.
- Por isso o card também muda sem ação da pessoa: `queued` ou `downloading` para `paused` quando o motor parou o torrent, e `paused` para `queued`, `downloading` ou `delivering` quando o motor o retoma ou o conclui.
- Resposta torta do daemon (campo ausente ou de outro tipo) é normalizada e não derruba a passada de leitura.

## Dados

Migração `0006_torrent` (MariaDB e SQLite, escrita à mão): três tabelas novas, nenhum dado existente muda; as restrições da Atividade passam a aceitar a entidade `torrent` e a ação `download`.

### `torrents`

| Coluna | O que guarda |
|---|---|
| `id` | chave |
| `info_hash` | hash em minúsculas (40 hex, o do `btih`). Índice, não único: o mesmo hash volta a ser adicionado depois de concluído, cancelado ou com erro |
| `name` | nome do torrent (o `dn` do magnet até os metadados chegarem; sem `dn`, o próprio hash) |
| `origin` | `magnet` ou `file` |
| `state` | um dos nove estados acima |
| `total_size`, `chosen_size`, `downloaded` | bytes: de todos os arquivos, dos escolhidos e já baixados dos escolhidos |
| `error` | mensagem do motor ou texto fixo nosso, nunca com URL ou credencial |
| `added_by` | nome mostrado da conta que adicionou |
| `dismissed_at` | nulo enquanto o card está visível |
| `identity` | JSON, nulo sem id: o título do TMDB resolvido pelo id do IMDb dado no "Baixar" (`imdbId`, `tmdb`, `season`), usado na entrega (migração `0009_torrent_identidade`) |
| `created_at`, `updated_at` | datas |

### `torrent_files`

| Coluna | O que guarda |
|---|---|
| `torrent_id` | torrent dono (apagar o torrent apaga as linhas) |
| `file_index` | posição no torrent (único com `torrent_id`) |
| `path` | caminho relativo ao torrent, com `/`; nunca relativo a `DATA_DIR` |
| `size` | bytes |
| `kind` | `video`, `subtitle` ou `other` |
| `chosen` | 0 ou 1 |
| `locked_reason` | por que não pode ser escolhido ("Não usado pelo Friend Cine", "Maior que 2 MB", "Nome de arquivo inválido", "Caminho longo demais" para caminho de mais de 740 caracteres no torrent); nulo quando pode |
| `incoming_id` | a linha da Entrada em que o vídeo virou (nulo antes da entrega; volta a nulo se a linha da Entrada some) |
| `used_in` | onde a legenda já foi ligada (`T1:E1` ou o nome do título); nulo se nunca foi usada |

### `loose_subtitles`

| Coluna | O que guarda |
|---|---|
| `torrent_id` | torrent de origem; nulo se o torrent foi apagado do banco |
| `path` | caminho em `DATA_DIR` (`torrents/<id>/…`); único; nunca sai nas respostas |
| `original_name` | nome do arquivo |
| `language` | idioma sugerido pelo nome do arquivo (`und` se não reconhecido) |
| `size` | bytes |
| `created_at` | data |

Fora do banco: o conteúdo do `.torrent` em `DATA_DIR/torrents/<id>.torrent` (modo 0600) e os arquivos baixados em `DATA_DIR/torrents/<id>/`.

## Rotas

Contrato em `packages/shared/src/api/routes.ts` (o contrato tem hoje 102 rotas). Todas pedem sessão com `torrent.manage` (401 sem sessão, 403 sem a permissão; ver [área administrativa](admin-e-login.md)). Erros saem em `{ error: { code, message } }`.

| Rota | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /api/v1/disk` | | `{ free, total, reserve, committed }` em bytes (`free` e `total` nulos sem leitura do disco) | |
| `GET /api/v1/torrents` | | `{ available, items }`: os torrents não dispensados, do mais novo para o mais velho, com os arquivos. `available` falso: a API subiu sem `TRANSMISSION_URL` | |
| `POST /api/v1/torrents/magnet` | `{ magnet }` (1 a 8192 caracteres) | o torrent (em `metadata`; o já em andamento com o mesmo hash volta o mesmo card) | 400 magnet inválido (não é `magnet:?`, sem `xt`, hash malformado, só `btmh`); 503 `TORRENT_UNAVAILABLE` |
| `POST /api/v1/torrents/file` | `{ filename, content }`, `content` em base64 (corpo até 14 MiB) | o torrent (em `choosing`) | 400 base64 inválido, acima de 10 MB, bencode inválido, `.torrent` só da versão 2, mais de 20000 arquivos; 503 |
| `POST /api/v1/torrents/:id/start` | `{ fileIds, imdbId? }` (ids de `torrent_files`, ao menos um; `imdbId` opcional, o id `tt…` ou o endereço da página do IMDb) | o torrent (em `queued`) | 404; 409 fora de `choosing`; 400 id inexistente ou travado (id repetido é aceito: a lista é deduplicada, `[5,5]` vale como `[5]`); 400 `imdbId` sem id; 404 "O TMDB não conhece esse id"; 507 `INSUFFICIENT_STORAGE`; 503 (também sem TMDB, quando veio `imdbId`) |
| `POST /api/v1/torrents/:id/pause` | | o torrent (em `paused`) | 404; 409 se não está em `queued` ou `downloading`; 503 |
| `POST /api/v1/torrents/:id/resume` | | o torrent (em `queued`, ou em `downloading` ou `delivering` se o `tick` já o levou adiante durante a chamada ao motor) | 404; 409 se não está em `paused`; 503 |
| `POST /api/v1/torrents/:id/cancel` | | o torrent (em `canceled`) | 404; 409 em `delivering`, `done` ou `canceled` |
| `POST /api/v1/torrents/:id/dismiss` | | o torrent (`failed`: tira do motor, salvo se outra linha ativa tem o mesmo info hash, e apaga `torrents/<id>/` e `torrents/<id>.torrent`; `canceled`: só apaga as duas pastas; `done` só some da lista) | 404; 409 fora de `done`, `canceled` e `failed` |
| `GET /api/v1/loose-subtitles` | | `{ items }`: `id`, `name`, `language`, `size`, `torrentName`, `createdAt` | |
| `DELETE /api/v1/loose-subtitles/:id` | | `{ ok: true }` (apaga a linha e o arquivo; apaga a pasta do torrent se nada mais espera nela) | 404 |
| `POST /api/v1/sources/:id/loose-subtitle` | `{ looseId, language, label }` | a faixa nova (`SubtitleTrack`); a solta continua na lista | 404 solta ou fonte; 409 caminho inválido ou arquivo sumiu; 400 formato, mais de 2 MB, conversão falhou; 503 |

Sem `TRANSMISSION_URL` (motor indisponível), rota por rota: `GET /torrents` responde `available: false`; `cancel` e `dismiss` respondem 200 (tirar o torrent do motor é melhor esforço, a falha vira aviso no log e as pastas saem do mesmo jeito); `magnet`, `file` e `start` dão 503 `TORRENT_UNAVAILABLE`; `pause` e `resume` conferem antes o torrent e o estado (404, 409) e só então dão 503.

### Entrada e classify

- `GET /api/v1/incoming`: cada item traz `torrent`, nulo para arquivo que não veio de torrent, ou `{ id, name, subtitles }`. Cada legenda: `fileId`, `name`, `language`, `size`, `paired` (casa com este vídeo pelo nome) e `usedIn` (onde já foi ligada). O caminho do servidor não sai.
- `POST /api/v1/incoming/:id/classify` ganhou `subtitleFileIds` (opcional): omitido, liga as legendas do par; `[]`, nenhuma; uma lista, exatamente essas (ids de `torrent_files` do mesmo torrent; 400 "Legenda que não é deste torrent" para qualquer outro). As legendas são ligadas depois que o vídeo já foi classificado: uma que falha vira aviso no log e não derruba a classificação.
- `DELETE /api/v1/incoming/:id` apaga também o que está em `torrents/` (além de `importar/`, `incoming/` e `originals/`).
- Id do IMDb no "Baixar": o `imdbId` do start é resolvido no TMDB (`/find`) antes de conferir o disco e de mudar o estado; id que o TMDB não conhece recusa o início, sem baixar nada. Na entrega, cada vídeo do torrent ganha a sugestão desse título (nome e ano do TMDB): filme vale para todos os vídeos; série completa a temporada e o episódio pelo nome do arquivo, pelo começo do nome (`01 - Pilot`) e pela temporada escrita na pasta do vídeo ou, sem ela, no nome do torrent (`Season 1`, `1ª temporada`, `S01`; uma faixa como `Season 1-7` não decide). A temporada que o nome do arquivo só supõe (`Nome - 05`) fica por último. Sem `imdbId`, a sugestão continua vindo do nome do arquivo.
- Par automático: casa pelo nome-base (`Filme.mkv` com `Filme.pt-BR.srt` e `Filme.srt`; os componentes finais de idioma e `forced`, `sdh`, `cc` não contam); com um vídeo só no torrent, todas as legendas são dele. O idioma sai do nome (`pt-BR`, `por`, `eng`…); sem idioma reconhecível, `und`.
- Cada legenda ligada cria uma `SubtitleTrack` pelo mesmo caminho das legendas enviadas no editor (`addSubtitleText`). `.ass` e `.ssa` viram WebVTT pelo FFmpeg, sem o estilo, e o rótulo termina em "(sem estilo)".

## Regra de disco

`livre − compromisso − tamanho novo ≥ reserva`, com `livre` lido por `statfs` em `DATA_DIR`.

| Entrada | Regra |
|---|---|
| criação de envio (tus) | confere o tamanho declarado; recusa antes de receber qualquer byte com 507 `INSUFFICIENT_STORAGE` e a mensagem "Sem espaço no servidor: faltam 3,2 GB (o servidor guarda 10 GB de reserva)"; envio sem tamanho declarado é recusado com 400 |
| `POST /torrents/:id/start` | confere o tamanho escolhido, dentro da fila do serviço (o compromisso do start anterior já está gravado); recusa com o mesmo 507 |
| download em curso | já contado no compromisso desde o "Baixar" |
| entrega à Entrada, classificar | não gravam espaço novo (o arquivo fica onde baixou; mover no mesmo disco não ocupa) |
| jobs da fila | com `livre` abaixo da reserva só começam jobs `probe`; os outros esperam em `queued` e voltam sozinhos (a fila relê o disco a cada 30 s). Nenhum estado novo de job |
| legenda enviada no editor, pasta `importar/` | fora da regra |

Compromisso = o que falta dos envios em curso (tamanho declarado menos o recebido) mais o que falta dos torrents em `queued`, `downloading` e `paused`, calculado como `chosen_size − downloaded` (nunca negativo). Como o Transmission roda com `preallocation: 0`, o espaço ainda não gravado não aparece no `livre`, e a conta não conta o mesmo byte duas vezes. Sem leitura do disco (`statfs` falha), o portão fica aberto.

Na Fila, com `livre` abaixo da reserva, uma faixa diz "Conversões paradas: pouco espaço no disco (12 GB livres, reserva de 10 GB)". O card do torrent usa `GET /disk` para mostrar o livre e desabilitar o "Baixar" quando não cabe; o servidor confere de novo ao receber.

## O que o Transmission faz e o que a API faz

| Transmission (processo à parte, RPC só em `127.0.0.1`) | API (`apps/api/src/torrent/`) |
|---|---|
| fala com rastreadores e pares; escuta a porta de pares (51413, TCP e UDP) no servidor, sem pedir ao roteador que a abra (sem UPnP nem NAT-PMP) | lê o `.torrent` (bencode próprio), calcula o info hash e classifica os arquivos, sem o Transmission |
| baixa os arquivos escolhidos em `DATA_DIR/torrents/<id>/`, com `.part` nos incompletos | grava o `.torrent` em `torrents/<id>.torrent`; o `.torrent` só vai ao Transmission no "Baixar" |
| mantém 2 downloads ao mesmo tempo e enfileira o resto | confere a reserva de disco e decide quando o torrent pode começar |
| guarda o próprio estado e o retoma ao reiniciar | casa os torrents do banco com os do Transmission pelo info hash ao subir (`reconcile`) e lê o motor a cada 2 s, só com torrent em andamento (`poll`) |
| busca os metadados do magnet (limite de 1 KB/s até a escolha; pausado quando chegam) | reconstrói o magnet só com `xt`, `dn` e até 10 rastreadores `http`, `https` ou `udp` antes de entregá-lo |
| para de semear (`ratio-limit` 0) | ao concluir, tira o torrent do Transmission mantendo os arquivos; daí em diante os arquivos são da API |
| | entrega, classifica, converte, limpa as pastas, registra a Atividade |

O motor fica atrás da interface `TorrentEngine` (`engine.ts`): adicionar por magnet ou por `.torrent`, escolher arquivos, pausar, retomar, remover, ler o estado. Há a implementação do Transmission (`transmission.ts`, RPC com `fetch`) e a indisponível (sem `TRANSMISSION_URL`); os testes usam um motor falso. Trocar por outro motor não mexe nas rotas, na Entrada nem nas telas.

Concorrência: tudo que muda estado e fala com o motor (adicionar, baixar, pausar, retomar, cancelar, dispensar) passa por uma fila serial dentro do serviço (uma API por banco). O `poll` fica de fora e confere o hash de quem está a caminho do motor para não tomá-lo por perdido.

### Configuração

| Chave do `.env` | Padrão | Efeito |
|---|---|---|
| `TRANSMISSION_URL` | vazio | endereço do RPC (`http://127.0.0.1:9091/transmission/rpc`); `http` ou `https`, sem usuário nem senha na URL; vazio: a API sobe sem torrent |
| `TRANSMISSION_USER`, `TRANSMISSION_PASSWORD` | vazio | login do RPC |
| `DISK_RESERVE_GB` | `10` | reserva de disco (vazio ou só espaços vale o padrão) |

`scripts/friend-cine.sh torrent` instala e configura o Transmission no Alpine e grava as três chaves de torrent no `.env`; ver [instalação](../instalacao.md#torrent).

## Quem pode (RBAC)

O site fica atrás do login. Quem fez é a conta da sessão: o nome mostrado dela vai para a Atividade e para `torrents.added_by`.

| Ação | Quem |
|---|---|
| ver e mexer nos torrents (listar, adicionar, baixar, pausar, retomar, cancelar, dispensar) | sessão com `torrent.manage` |
| legendas soltas (listar, apagar, ligar a uma fonte) | sessão com `incoming.manage` |
| o disco (`GET /api/v1/disk`) | sessão com `server.read` |

Atividade: entidade `torrent` com as ações `create` (adicionado, com o info hash, nunca o magnet), `cancel` e `download` (concluído, com o tamanho escolhido); cada vídeo entregue entra como item da Entrada (`upload`).

## Segurança

- O `.torrent` é lido por um leitor de bencode próprio (`bencode.ts`), sem dependência nova, com limites: até 32 níveis de profundidade, 500 mil nós, inteiros de até 20 caracteres, 20000 arquivos, 10 MB. Recusa bytes sobrando depois do fim; a chave `__proto__` vira chave comum (dicionário sem protótipo); `/` dentro de um componente de caminho trava o arquivo.
- O magnet nunca é gravado: vai ao motor reconstruído e só o info hash fica no banco e na Atividade. O log do servidor registra método e URL, nunca o corpo.
- As credenciais do Transmission (`TRANSMISSION_URL`, `TRANSMISSION_USER`, `TRANSMISSION_PASSWORD`) nunca vão para log, URL, mensagem de erro nem resposta: o cliente RPC não repassa `cause`, troca qualquer ocorrência por `***` no texto do motor, não segue redirecionamento (`redirect: 'error'`, para o `Authorization` nunca ir a outro host) e dá prazo de 15 s a cada chamada.
- Todo caminho de `torrents/<id>/…` passa por `resolveInside`. Nome de arquivo com `..`, `/` no meio de um componente, `\`, NUL ou caractere de controle vira arquivo travado ("Nome de arquivo inválido") e nunca é lido, movido nem apagado. Caminho repetido dentro do torrent ganha um sufixo que o torna travado.
- O descarte da Entrada só apaga dentro de `importar/`, `incoming/`, `originals/` e `torrents/`; a limpeza de pasta só apaga `torrents/<id>/` e `torrents/<id>.torrent` com `id` inteiro vindo do banco.
- A leitura e o DELETE das legendas soltas e a leitura das legendas do torrent conferem também o caminho real (`realpath`) dentro de `torrents/<id>/` (`real-inside.ts`).
- FFmpeg só entra para converter `.ass` e `.ssa`, com o demuxer fixo (`-f ass`) e só o protocolo `file`, num diretório temporário de nome gerado, sem shell. Erro do FFmpeg (que traz trecho do arquivo e caminho) nunca sai: vira "Não foi possível converter a legenda".
- O RPC escuta só em `127.0.0.1`, com usuário e senha. A porta de pares (51413, TCP e UDP) escuta no servidor: `port-forwarding-enabled` falso só desliga UPnP e NAT-PMP, ou seja, o Transmission não a abre no roteador. Para fechá-la de verdade, use o firewall do host (bloquear a entrada nessa porta; as conexões de saída, com que o download funciona, continuam).
- As respostas de torrent e de legendas soltas não trazem o caminho do servidor.

## Desempenho e limites

| Item | Valor |
|---|---|
| arquivos por torrent (`MAX_FILES`) | 20000 (acima disso: recusado no `.torrent`; `failed` no magnet) |
| `.torrent` | 10 MB (corpo da rota 14 MiB por causa do base64) |
| magnet | 8192 caracteres |
| legenda (`SUBTITLE_MAX_BYTES`) | 2 MB; maior vem desmarcada e travada |
| downloads simultâneos | 2 (o resto `queued` no Transmission) |
| leitura do motor (`poll`) | a cada 2 s, só com torrent em `metadata`, `queued`, `downloading` ou `paused`; passadas não se sobrepõem |
| resposta do Transmission | até 16 MB lidos; prazo de 15 s por chamada |
| gravação no banco dos arquivos | em lotes de 1000 (9000 variáveis, abaixo do limite do SQLite), numa transação com prazo de 120 s em vez dos 15 s padrão: 20.000 arquivos levaram 23 s num MariaDB local |

## Critérios de aceite

- Colar um magnet válido mostra um card em "Buscando o conteúdo"; ao chegarem os metadados, a lista de arquivos. O `.torrent` solto não vai ao Transmission antes do "Baixar"; o magnet vai antes, já em andamento (`paused: false`, todos os arquivos marcados) e limitado a 1 KB/s, até a API ler o motor e mandar o `torrent-stop` com os metadados, então pode gravar um pouco de dado antes da escolha.
- Soltar um `.torrent` mostra a lista de arquivos na hora, sem o Transmission.
- "Baixar" mostra progresso, velocidade, tempo restante e pares; Pausar, Retomar e Cancelar funcionam (cancelar apaga o que já veio).
- Concluído, cada vídeo escolhido está na Entrada com a sugestão pelo nome do arquivo, ou pelo título do id do IMDb dado no "Baixar"; o card diz quantos.
- Classificar liga as legendas do par; a pessoa pode marcar e desmarcar; as nunca usadas viram soltas quando o último vídeo do torrent sai da Entrada.
- Envio ou torrent que não cabe com a reserva volta 507 com a mensagem; abaixo da reserva só roda `probe`.
- Sem `TRANSMISSION_URL`, o resto do site funciona e o torrent aparece como indisponível.
- Torrent concluído vira `done` (entregue), nunca "Pausado" a 100%, mesmo com o Transmission parando ao concluir.
- Dispensar um torrent com erro apaga o que já foi baixado e o `.torrent`.

## Casos de borda

- O mesmo hash pedido duas vezes ao mesmo tempo, ou com um card em andamento: um card só (a fila serial garante). Depois de `done`, `canceled` ou `failed`, adicionar de novo cria um card novo.
- O Transmission perde o torrent: o card vira `failed` ("O Transmission perdeu este torrent; adicione de novo"). Torrent ainda em `metadata` perdido também, porque o magnet não é gravado.
- A API reinicia no meio de um download: ao subir, o `reconcile` casa pelo info hash e o card volta a andar; um torrent em `delivering` é reentregue.
- A entrega é idempotente e atômica: só age em `delivering`, pula vídeo já ligado a uma linha da Entrada e grava as linhas da Entrada, `incoming_id`, as atividades e o estado `done` numa transação. Arquivo ausente: `failed` com "Arquivo ausente: <nome>".
- `.torrent` só da versão 2 e magnet só com `btmh`: recusados (o Friend Cine só segue o `btih`, o hash da versão 1; o torrent híbrido entra pelo `btih`).
- Torrent só com legendas escolhidas: viram soltas na entrega.
- Legenda cujo arquivo sumiu: o classify segue (200) e a faixa não nasce, com aviso no log.
- Legenda em windows-1252, com BOM ou `.ass` com estilo: lida (UTF-8 estrito, senão windows-1252), convertida; acima de 2 MB: travada.
- A mesma legenda serve a mais de um vídeo do torrent; a solta continua na lista depois de ligada.
- Arquivo cujo caminho no torrent passa de 740 caracteres: travado ("Caminho longo demais"); o resto do torrent segue.
- Aviso ou erro de rastreador (`error` 1 e 2 do RPC) não derruba o torrent; só o erro local (`error` 3) o leva a `failed`.

## Volta (rollback)

Parar o serviço (`scripts/friend-cine.sh stop`), restaurar a cópia do banco gravada pelo `friend-cine.sh update` em `DATA_DIR/backups/` e voltar o clone ao commit anterior. A restauração depende do banco:

- **SQLite:** trocar o arquivo do banco pela cópia `fcine-AAAAMMDD-HHMMSS.db` resolve; a cópia não tem as três tabelas novas.
- **MariaDB:** restaurar o `.sql` **não basta**. A cópia sai de `mariadb-dump --single-transaction` sem apagar o banco, então a restauração só derruba e recria as tabelas que estavam na cópia: `torrents`, `torrent_files` e `loose_subtitles` ficam, e `_prisma_migrations` volta sem a `0006`. Um novo deploy daria o erro 1050 (`Table 'torrents' already exists`) e a API não subiria. Apague as três tabelas, nesta ordem por causa das chaves estrangeiras, e só então restaure a cópia:

`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME` e `DATA_DIR` são as variáveis do `.env` do Friend Cine.

```sh
read -rs MYSQL_PWD && export MYSQL_PWD   # a senha do .env; nunca na linha de comando
mariadb -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" -e 'DROP TABLE torrent_files, loose_subtitles, torrents;'
mariadb -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" < "$DATA_DIR/backups/fcine-AAAAMMDD-HHMMSS.sql"
```

A `0006` não se reaplica no MariaDB: o DDL do MariaDB não é transacional. Se ela falhar no meio, o banco fica com parte das tabelas e o `migrate deploy` seguinte dá o mesmo 1050; o caminho é restaurar a cópia (com o `DROP TABLE` acima) e tentar de novo. O `prisma migrate resolve` só à mão, por quem conhece o estado do banco.

Sem `TRANSMISSION_URL` no `.env`, o torrent fica desligado sem mexer em código. O erro 1050 na reaplicação foi reproduzido num MariaDB 12.2.2 descartável; a volta completa (parar, restaurar, voltar o commit, subir) não foi ensaiada no servidor.

## Melhorias futuras e o que ficou de fora

Ver [backlog](../backlog.md#torrent-e-legendas-soltas). Fora desta entrega, de propósito:

- **Torrent só da versão 2:** recusado, tanto o `.torrent` quanto o magnet só com `btmh`; o híbrido entra pelo `btih`.
- **Semear:** o Transmission para ao concluir.
- **Busca de torrents na internet.**
- **Login ou permissão para torrent.**
- **Peça em Go** como motor: a interface `TorrentEngine` deixa a porta aberta.

## O que mudou ao implementar

Em relação ao desenho aprovado:

- A "janela de classificar" do desenho é a linha da Entrada (`IncomingRow`): as legendas do torrent aparecem numa seção dessa linha, e não numa janela.
- A legenda solta continua disponível depois de ligada a um vídeo (serve a vários); só some quando alguém a apaga.
- O link magnético não é gravado, nem inteiro nem em parte: só o info hash. Se o Transmission perde um torrent ainda em `metadata`, o card vira `failed`.
- O compromisso dos torrents é `chosen_size − downloaded` dos torrents em `queued`, `downloading` e `paused`, não o tamanho escolhido inteiro.
- `delivering` é transitório e não tem "Dispensar" nem "Cancelar".
- A entrega é idempotente e atômica, e é retomada na partida da API.
- As legendas do torrent são uma escolha por arquivo no classify (`subtitleFileIds`), não uma lista decidida só pelo par.
- O magnet entregue ao motor é reconstruído só com `xt`, `dn` e até 10 rastreadores `http`, `https` ou `udp`; `ws`, `xs`, `as` e `x.pe` ficam de fora.
- Dois pedidos do mesmo hash são serializados dentro do processo; não há índice único no hash.
- O `.torrent` fica em `torrents/<id>.torrent` (modo 0600) e só vai ao Transmission no "Baixar".
- O rótulo `(sem estilo)` das legendas `.ass` e `.ssa` fica sem idioma na frente: o rótulo é só "(sem estilo)" quando a pessoa não escreve outro.
- Caminho repetido dentro do torrent, em `.torrent` e em magnet, ganha um sufixo que o trava, em vez de colidir.
- A lista de idiomas reconhecidos pelo nome do arquivo é fechada (códigos ISO 639-2 conhecidos mais `pt-BR`), para palavras como `sdh` ou `the` não virarem idioma.
- O 507 sai no corpo JSON da API (o tus trocaria um 5xx por "Erro interno").
- A migração se chama `0006_torrent`: a `0005` já era outra no ramo principal.
- A faixa de disco da Fila e a rota `GET /api/v1/disk` entraram junto, como previsto.

## Limites e riscos conhecidos

| Limite | Por que importa | Mitigação |
|---|---|---|
| **GET cego a rastreador ou webseed.** A API não faz a busca; o Transmission faz, a mando de quem enviou o magnet ou o `.torrent` (`announce`, `url-list`) | quem tem `torrent.manage` pode apontar um rastreador `http` para um endereço da rede interna | o magnet é reduzido a `xt`, `dn` e 10 rastreadores `http`, `https` ou `udp`; o resto fica com um firewall de saída no servidor que impeça o Transmission de falar com a rede interna |
| **Rastreador `http` ou `udp` aponta para host interno** | mesmo ponto | mesmo: firewall de saída |
| **Pares em IP interno (DHT e PEX).** O `settings.json` não desliga DHT nem PEX (padrão do Transmission: ligados), então ele conecta em pares de qualquer endereço, inclusive IPs internos que um par anuncie | conexões de saída para a rede interna a mando de terceiros | mesmo: firewall de saída; o aviso também está em [instalação](../instalacao.md#torrent) |
| **Torrent órfão no Transmission** quando o `torrent-add` do magnet estoura o prazo (15 s) depois de o Transmission já ter adicionado e a limpeza também falha | a API já conhece o info hash (o `btih` do magnet) e, ao desistir do `torrent-add`, manda removê-lo por ele, em melhor esforço, sem os dados (o hash pode ser de um torrent já entregue cuja parada falhou, e com os dados o Transmission apagaria a pasta dele), e apaga à mão só a pasta da linha nova; o órfão só sobra se o motor aceitou o add depois de a API desistir ou se essa remoção falhou, e então ele fica sem o limite de 1 KB/s (que vem numa segunda chamada) e a API já apagou o card | prazo curto por chamada, remoção por hash quando o add estoura e limpeza do que a API acabou de adicionar quando é o `torrent-set` que falha; um órfão aparece na lista do Transmission e se remove à mão com o `transmission-remote` (pacote à parte: `apk add transmission-remote`) |
| **`realpath` só em parte.** A leitura das legendas e o DELETE das soltas conferem o caminho real dentro de `torrents/<id>/`; a entrega do torrent e o move do vídeo no classify conferem só por texto (`resolveInside`) | só importa se algo criar link simbólico ou junção na pasta do torrent; o Transmission não materializa links vindos dos metadados | o Transmission e a API rodam com o mesmo usuário (`command_user` do serviço) e a pasta de dados é só desse usuário; ver o backlog para estender a conferência |
| **Janela entre a conferência e o uso do arquivo (TOCTOU).** `realInside` devolve o caminho real, mas a leitura e o `rm` usam o caminho léxico | dá para trocar o arquivo por um link entre as duas chamadas | só vale para quem já escreve em `torrents/` com o mesmo usuário do servidor, então não muda quem pode o quê; aceito e documentado |
| **Idioma pelo nome do arquivo.** `It.2017.srt` vira `ita`; só valem os códigos ISO conhecidos; a lista não tem `ice`, `msa`, `nob`, `glg` | idioma errado ou `und` | o idioma e o rótulo são editáveis ao ligar a solta no editor; ampliar a lista quando aparecer |
| **Legenda UTF-16 com BOM** cai em windows-1252 | texto ilegível | a pessoa vê no editor e envia outra; converter para UTF-8 antes |
| **`.ass` sem tempo limite no FFmpeg** | um arquivo patológico prende o processo | demuxer fixo e protocolo `file`; legenda até 2 MB; ver o backlog |
| **A lista de "Legendas soltas" só carrega ao abrir a página** | soltas criadas depois (torrent concluído, classify) só aparecem ao recarregar a página | erro de carga mostra "Tentar de novo"; recarregar junto com os torrents está no backlog |
| **Sem anúncio por leitor de tela ao ligar a solta no editor** | só o foco volta ao botão | o painel mostra a faixa nova na lista |
| **Reserva de disco do envio checada na criação, não durante o crescimento** | um envio que passa do declarado, ou dois criados no mesmo instante, passam da reserva | a reserva é folga de 10 GB (guarda macia, não cota) |
| **A fila de conversão só olha o livre contra a reserva, não o compromisso.** `isLow` é `livre < reserva`; o que os torrents ainda vão gravar não entra | com 100 GB livres, reserva de 10 GB e um torrent de 89 GB ainda não baixado, as conversões começam (o livre está acima da reserva) e o torrent pode terminar em ENOSPC (sonda do revisor) | decisão do desenho: o portão de conversão não muda; a reserva de 10 GB é a folga |
| **`torrents` e `torrent_files` só crescem.** As linhas nunca são apagadas, só dispensadas | com o tempo as tabelas aumentam sem limite | `GET /torrents` só traz os não dispensados; não há limpeza automática (fica para quando incomodar) |

## Roteiro do deploy e conferência no servidor real

Nada disto roda sem o ok do dono. É o roteiro e a lista do que só o servidor real mostra.

1. Anotar o commit em execução e a revisão em que o banco está, por `SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at;` (só leitura; rode com o cliente `mariadb` no MariaDB e com o `sqlite3` no SQLite, se estiver instalado). O `migrar` não imprime a revisão nem a migração aplicada, e o boot só escreve "Preparando o banco de dados…". O `friend-cine.sh update` já grava a cópia do banco em `DATA_DIR/backups/` antes de mudar o código.
2. `scripts/friend-cine.sh update`: aplica a migração `0006_torrent` no boot (três tabelas novas; nenhum dado existente muda). Depois do deploy, rodar o mesmo `SELECT`: a última linha deve ser `0006_torrent`, com `finished_at` preenchido (não há linha de log que o mostre). Na `main`, a `0005` é outra migração; a ordem final se confere na junção dos ramos, antes do deploy.
3. `scripts/friend-cine.sh torrent`, depois `scripts/friend-cine.sh restart`.
4. **Volta:** ver "Volta (rollback)".

**Conferir no servidor real (Transmission), antes de dar por pronto:**

- Magnet: o `torrent-add` vai com `paused: false` e todos os arquivos marcados, e só depois vem o `downloadLimit: 1` (1 KB/s), até a API mandar o `torrent-stop` com os metadados. O Transmission pode então gravar um pouco de dado de arquivo antes do "Baixar": listar `DATA_DIR/torrents/<id>/` logo depois de `choosing` e medir quanto, e ver se o 1 KB/s atrasa a troca de metadados; se for mais do que se aceita, trocar a estratégia (por exemplo, todos os arquivos `files-unwanted` assim que o torrent é adicionado) na implementação do motor, sem mexer nas rotas.
- A pré-alocação: `preallocation: 0` realmente não reserva o tamanho final (comparar `livre` antes e durante o download com o `GET /disk`), senão o compromisso conta o espaço duas vezes.
- Permissões: a API consegue mover (`classify`) e apagar (descarte, cancelar, limpeza) o que o Transmission grava, e o `settings.json` fica com o dono certo; o `ratio-limit: 0` faz o Transmission parar de semear mesmo com a API parada.
- Arquivo incompleto com `.part` e a pasta `DATA_DIR/torrents/<id>/` por torrent; arquivo de uma pasta do torrent que cruza peças (arquivos não escolhidos criados pelo Transmission) sai na limpeza.
- Fila: dois downloads ao mesmo tempo e o terceiro em `queued`.
- Rede: `ss -ltn` mostra o RPC em `127.0.0.1:9091` **e** a porta de pares em `*:51413` (o Transmission só não a abre no roteador); se a 51413 não deve receber conexões de fora, bloquear a entrada nela no firewall do host.
- Reiniciar a API no meio de um download: o card volta a andar pelo info hash.
- Disco: um envio de teste maior que o livre menos a reserva volta 507 com a mensagem; com o disco abaixo da reserva a Fila mostra a faixa e os jobs de conversão esperam.
- `friend-cine.sh torrent` no Alpine real: nome do pacote (`transmission-daemon`), caminho de `/usr/bin/transmission-daemon` e a opção `--config-dir`.
- Versão do FFmpeg do Alpine: o `-f ass` e `-protocol_whitelist file` na conversão de `.ass` (testar um `.ass` e um `.ssa`).
- Corpo de uns 13 MB no RPC: um `.torrent` grande (10 MB) em base64 passa no `torrent-add`; o limite do `rpc` do Transmission não o recusa.
- 403 do Transmission: com `rpc-whitelist` o RPC pode recusar o acesso (a API mostra "O Transmission recusou o acesso deste servidor"); conferir que `127.0.0.1` passa.
- O `settings.json` com a senha regravada em hash: o Transmission troca a senha em texto por hash ao subir; rodar `friend-cine.sh torrent` de novo não pode quebrar o login (o `.env` mantém a senha em texto).
- Concluído vira `done`, não `paused`: baixar um torrent pequeno até 100% com a API ligada; o card passa por `delivering` e termina em `done`, sem ficar "Pausado", mesmo com o Transmission parando ao concluir (`ratio-limit` 0).
- Reboot com download em andamento: reiniciar o servidor (não só a API); os dois serviços (`friend-cine-torrent` e `friend-cine`) sobem, o card volta a andar e não vira `failed` com "O Transmission perdeu este torrent" (o RPC pode responder antes de o Transmission carregar os torrents salvos).
- Serviço de fábrica: o pacote traz o serviço `transmission-daemon` (pelo `transmission-daemon-openrc`); ele não deve ficar ligado no boot (`rc-update show` lista só `friend-cine-torrent`), senão disputa a porta 9091 com o nosso.
- Dispensar um torrent `failed`: `torrents/<id>/` e `torrents/<id>.torrent` somem e o torrent sai da lista do Transmission.

## Torrent readicionado

Readicionar um torrent que o Transmission ainda guarda (card com erro cujo torrent ficou no motor, início que estourou o prazo, parada que falhou) faz o Transmission responder `torrent-duplicate` e manter o torrent antigo, com a pasta e a escolha de arquivos dele. O motor avisa o duplicado, e a API, se nenhum outro card ativo tem aquele hash, tira o torrent antigo do motor sem apagar dados e o adiciona de novo, na pasta `torrents/<id>/` do card novo e com a escolha dele; a sobra do card antigo fica com ele até ser dispensado. Se o Transmission não soltar o torrent antigo, o card novo falha com "O Transmission ainda guarda este torrent de um card antigo e não o soltou; tente de novo" (no magnet, nenhum card fica). Dispensar ou cancelar um card nunca apaga a pasta em que o motor grava o torrent de outro card ativo do mesmo hash: a API confere a pasta no Transmission (`downloadDir`) e, sem resposta dele, mantém a pasta. O motor só apaga os dados quando nenhuma outra linha, mesmo encerrada, tem o hash. A semântica do duplicado (pasta e escolha mantidas) não foi verificada num Transmission real.

## Referência de torrent por arquivo de origem

Cada arquivo de origem que veio de um torrent guarda **de onde pode ser obtido de novo**: qual torrent e qual arquivo dentro
dele. O desenho está em [referência de torrent](../design/2026-12-10-referencia-de-torrent-design.md). Nesta entrega a
referência só é guardada, mostrada, editada e conferida; baixar o original de novo e soltar o original do disco são frentes
seguintes.

### Dados

- `torrents.magnet`: o link do download (`xt` com o código em hex, `dn` e até 10 rastreadores http, https ou udp). Para
  `.torrent` enviado, é montado com os rastreadores do arquivo (`announce` e `announce-list`).
- `torrent_refs`: um torrent de referência por código (`info_hash` único), com `name`, `magnet` e `origin` (`magnet`, `file`,
  `manual` ou `recovered`). Não é apagado quando fica sem ligações.
- `source_torrents`: uma ligação por origem (`source_id` único): `ref_id`, `file_index`, `file_path`, `file_size` e `verified`.
  Some junto com a origem.

`verified` é 1 quando o tamanho do arquivo da origem **medido no disco** é igual ao declarado no torrent, na hora da ligação.
Prova o tamanho, não o conteúdo.

### Como nasce

- Ao classificar um arquivo que veio de torrent, a referência e a ligação são gravadas na mesma transação da origem.
- Na primeira subida da API depois da migração, uma recuperação única liga o que já estava no acervo, seguindo o registro
  de atividade (entrega do torrent, classificar, item tocável). O que só casa por tamanho único entra como não conferido. A
  marca fica em `settings` com a chave `torrent_refs.backfill`, fora das configurações editáveis.
- Pelo card "Origem dos arquivos" da edição do título.

### Rotas

Todas pedem `torrent.manage`. O link só sai por elas.

| Rota | O que faz |
|---|---|
| `GET /api/v1/titles/:id/torrent-refs` | referências do título com as ligações, e as origens sem referência; `available` diz se a consulta de link novo funciona |
| `POST /api/v1/torrent-refs/lookup` | `{ magnet }`: lista os arquivos do torrent. Responde pelo banco quando o código já foi baixado; senão consulta o motor só pelos metadados |
| `POST /api/v1/titles/:id/torrent-refs/link` | `{ magnet, links: [{ sourceId, fileIndex }] }`: liga uma ou várias origens do título; 409 sem consulta recente; só arquivo de vídeo |
| `PATCH /api/v1/titles/:id/torrent-refs/:refId` | `{ magnet }`: troca o link (rastreadores, nome); 409 se o código for outro |
| `DELETE /api/v1/sources/:id/torrent-ref` | desliga uma origem |

### Consulta pelo motor

O Transmission não tem modo "só metadados": o torrent entra andando e é pausado assim que os metadados chegam. A consulta usa
uma pasta própria (`torrents/consulta-<código>`), espera até 60 segundos e sempre remove o torrent e a pasta no fim. Enquanto
um código está em consulta, adicionar, iniciar, cancelar ou dispensar esse código não mexe no torrent da consulta. Se o motor
já tinha o código, a consulta não remove nada e responde 409. Uma pasta de consulta que sobrar de uma queda é limpa na subida.

### Segurança

O link pode levar a chave pessoal de um rastreador privado. Ele fica em texto no banco e nas cópias do banco, aparece só nas
rotas acima e nunca vai a log, mensagem de erro, registro de atividade, `TitleDetail`, `TorrentSchema` ou eventos `torrents:*`.
