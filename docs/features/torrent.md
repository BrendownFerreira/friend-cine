# Torrent na Entrada e reserva de disco

Trazer um filme por `.torrent` ou link magnético, direto no servidor, sem baixar no computador e subir de novo, e uma regra de disco que vale para tudo o que grava: envio, torrent e conversão. O desenho aprovado está em `docs/design/2026-12-07-torrent-na-entrada-design.md`; este documento descreve o que foi construído e fecha com o que difere do desenho, os limites conhecidos e o roteiro do deploy. Telas: [web-telas](web-telas.md#torrent-na-entrada). Contratos: `packages/shared` (`routes`, `TorrentSchema`). A Entrada em si: [API do catálogo](api-catalogo.md).

## Problema e objetivo

Para pôr um filme no Friend Cine era preciso ter o arquivo e enviá-lo pela Entrada, ou copiá-lo para `importar/`. Agora há uma terceira porta: mandar um `.torrent` ou colar um link magnético e deixar o servidor baixar. Antes de qualquer download a pessoa vê o que o torrent traz e escolhe os arquivos; baixado, o vídeo segue o caminho do envio (Entrada, classificar, converter).

Requisitos funcionais:

- Aceitar `.torrent` (até 10 MB) e link magnético (`magnet:?` com `xt=urn:btih:` ou `xt=urn:btmh:`).
- Mostrar o conteúdo e deixar escolher antes de baixar. Por padrão vêm marcados os vídeos conhecidos (`VIDEO_EXT`) e as legendas (`.srt`, `.ass`, `.ssa`, `.vtt`); vídeo com `sample` no nome vem desmarcado.
- Entregar cada vídeo baixado à Entrada e ligar as legendas ao vídeo (par automático) ou guardá-las como soltas.
- Recusar qualquer gravação que passe da reserva de disco (10 GB, `DISK_RESERVE_GB`).

Não-requisitos: login ou permissão para torrent, busca de torrents, semear, abrir porta no roteador, baixar o que não é vídeo nem legenda, outro cliente além do Transmission.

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
    W->>A: POST /torrents/id/start {fileIds}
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
    queued --> paused: Pausar
    downloading --> paused: Pausar
    paused --> queued: Retomar
    downloading --> delivering: download completo
    queued --> delivering: já estava completo
    delivering --> done: vídeos na Entrada
    delivering --> failed: arquivo ausente ou erro
    queued --> failed: erro do motor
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
| `failed` | erro, com mensagem | Cancelar (apaga o que sobrou), Dispensar |
| `canceled` | cancelado, pasta apagada | Dispensar |

"Dispensar" não muda o estado: grava `dismissed_at` e o card some da lista para todos. A linha nunca é apagada, porque liga arquivos, legendas soltas, limpeza da pasta e Atividade.

## Dados

Migração `0006_torrent` (MariaDB e SQLite, escrita à mão): três tabelas novas, nenhum dado existente muda; as restrições da Atividade passam a aceitar a entidade `torrent` e a ação `download`.

### `torrents`

| Coluna | O que guarda |
|---|---|
| `id` | chave |
| `info_hash` | hash em minúsculas (40 hex; no btmh, os 64 hex do SHA-256). Índice, não único: o mesmo hash volta a ser adicionado depois de concluído, cancelado ou com erro |
| `name` | nome do torrent (o `dn` do magnet até os metadados chegarem; sem `dn`, o próprio hash) |
| `origin` | `magnet` ou `file` |
| `state` | um dos nove estados acima |
| `total_size`, `chosen_size`, `downloaded` | bytes: de todos os arquivos, dos escolhidos e já baixados dos escolhidos |
| `error` | mensagem do motor ou texto fixo nosso, nunca com URL ou credencial |
| `added_by` | apelido de quem adicionou (cabeçalho `x-actor`) |
| `dismissed_at` | nulo enquanto o card está visível |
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
| `locked_reason` | por que não pode ser escolhido ("Não usado pelo Friend Cine", "Maior que 2 MB", "Nome de arquivo inválido"); nulo quando pode |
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

Contrato em `packages/shared/src/api/routes.ts` (o contrato tem hoje 61 rotas). Todas as que mudam algo exigem o cabeçalho `x-actor` (400 `VALIDATION` "Informe seu apelido" sem ele). Erros saem em `{ error: { code, message } }`.

| Rota | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /api/v1/disk` | | `{ free, total, reserve, committed }` em bytes (`free` e `total` nulos sem leitura do disco) | |
| `GET /api/v1/torrents` | | `{ available, items }`: os torrents não dispensados, do mais novo para o mais velho, com os arquivos. `available` falso: a API subiu sem `TRANSMISSION_URL` | |
| `POST /api/v1/torrents/magnet` | `{ magnet }` (1 a 8192 caracteres) | o torrent (em `metadata`; o já em andamento com o mesmo hash volta o mesmo card) | 400 magnet inválido (não é `magnet:?`, sem `xt`, hash malformado); 503 `TORRENT_UNAVAILABLE` |
| `POST /api/v1/torrents/file` | `{ filename, content }`, `content` em base64 (corpo até 14 MiB) | o torrent (em `choosing`) | 400 base64 inválido, acima de 10 MB, bencode inválido, `.torrent` só da versão 2, mais de 20000 arquivos; 503 |
| `POST /api/v1/torrents/:id/start` | `{ fileIds }` (ids de `torrent_files`, ao menos um) | o torrent (em `queued`) | 404; 409 fora de `choosing`; 400 id repetido, inexistente ou travado; 507 `INSUFFICIENT_STORAGE`; 503 |
| `POST /api/v1/torrents/:id/pause` | | o torrent (em `paused`) | 404; 409 se não está em `queued` ou `downloading`; 503 |
| `POST /api/v1/torrents/:id/resume` | | o torrent (em `queued`) | 404; 409 se não está em `paused`; 503 |
| `POST /api/v1/torrents/:id/cancel` | | o torrent (em `canceled`) | 404; 409 em `delivering`, `done` ou `canceled` |
| `POST /api/v1/torrents/:id/dismiss` | | o torrent | 404; 409 fora de `done`, `canceled` e `failed` |
| `GET /api/v1/loose-subtitles` | | `{ items }`: `id`, `name`, `language`, `size`, `torrentName`, `createdAt` | |
| `DELETE /api/v1/loose-subtitles/:id` | | `{ ok: true }` (apaga a linha e o arquivo; apaga a pasta do torrent se nada mais espera nela) | 404 |
| `POST /api/v1/sources/:id/loose-subtitle` | `{ looseId, language, label }` | a faixa nova (`SubtitleTrack`); a solta continua na lista | 404 solta ou fonte; 409 caminho inválido ou arquivo sumiu; 400 formato, mais de 2 MB, conversão falhou; 503 |

Sem `TRANSMISSION_URL`, só o `GET /torrents` responde; o magnet e o `.torrent` válidos viram 503 `TORRENT_UNAVAILABLE`.

### Entrada e classify

- `GET /api/v1/incoming`: cada item traz `torrent`, nulo para arquivo que não veio de torrent, ou `{ id, name, subtitles }`. Cada legenda: `fileId`, `name`, `language`, `size`, `paired` (casa com este vídeo pelo nome) e `usedIn` (onde já foi ligada). O caminho do servidor não sai.
- `POST /api/v1/incoming/:id/classify` ganhou `subtitleFileIds` (opcional): omitido, liga as legendas do par; `[]`, nenhuma; uma lista, exatamente essas (ids de `torrent_files` do mesmo torrent; 400 "Legenda que não é deste torrent" para qualquer outro). As legendas são ligadas depois que o vídeo já foi classificado: uma que falha vira aviso no log e não derruba a classificação.
- `DELETE /api/v1/incoming/:id` apaga também o que está em `torrents/` (além de `importar/`, `incoming/` e `originals/`).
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
| fala com rastreadores e pares, só conexões de saída (sem UPnP nem NAT-PMP) | lê o `.torrent` (bencode próprio), calcula o info hash e classifica os arquivos, sem o Transmission |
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
| `DISK_RESERVE_GB` | `10` | reserva de disco |

`scripts/friend-cine.sh torrent` instala e configura o Transmission no Alpine e grava as três chaves de torrent no `.env`; ver [instalação](../instalacao.md#torrent).

## Quem pode (RBAC)

O site não tem login. O torrent é aberto a todos, como o envio. O "ator" é só o apelido no cabeçalho `x-actor`, que vai para a Atividade e para `torrents.added_by`; não autentica ninguém.

| Ação | Quem | Apelido (`x-actor`) |
|---|---|---|
| ver torrents, legendas soltas e o disco (GET) | qualquer um | não exige |
| adicionar, baixar, pausar, retomar, cancelar, dispensar | qualquer um | exige |
| apagar legenda solta, ligá-la a uma fonte | qualquer um | exige |

Atividade: entidade `torrent` com as ações `create` (adicionado, com o info hash, nunca o magnet), `cancel` e `download` (concluído, com o tamanho escolhido); cada vídeo entregue entra como item da Entrada (`upload`).

## Segurança

- O `.torrent` é lido por um leitor de bencode próprio (`bencode.ts`), sem dependência nova, com limites: até 32 níveis de profundidade, 500 mil nós, inteiros de até 20 caracteres, 20000 arquivos, 10 MB. Recusa bytes sobrando depois do fim; a chave `__proto__` vira chave comum (dicionário sem protótipo); `/` dentro de um componente de caminho trava o arquivo.
- O magnet nunca é gravado: vai ao motor reconstruído e só o info hash fica no banco e na Atividade. O log do servidor registra método e URL, nunca o corpo.
- As credenciais do Transmission (`TRANSMISSION_URL`, `TRANSMISSION_USER`, `TRANSMISSION_PASSWORD`) nunca vão para log, URL, mensagem de erro nem resposta: o cliente RPC não repassa `cause`, troca qualquer ocorrência por `***` no texto do motor, não segue redirecionamento (`redirect: 'error'`, para o `Authorization` nunca ir a outro host) e dá prazo de 15 s a cada chamada.
- Todo caminho de `torrents/<id>/…` passa por `resolveInside`. Nome de arquivo com `..`, `/` no meio de um componente, `\`, NUL ou caractere de controle vira arquivo travado ("Nome de arquivo inválido") e nunca é lido, movido nem apagado. Caminho repetido dentro do torrent ganha um sufixo que o torna travado.
- O descarte da Entrada só apaga dentro de `importar/`, `incoming/`, `originals/` e `torrents/`; a limpeza de pasta só apaga `torrents/<id>/` e `torrents/<id>.torrent` com `id` inteiro vindo do banco.
- A leitura e o DELETE das legendas soltas e a leitura das legendas do torrent conferem também o caminho real (`realpath`) dentro de `torrents/<id>/` (`real-inside.ts`).
- FFmpeg só entra para converter `.ass` e `.ssa`, com o demuxer fixo (`-f ass`) e só o protocolo `file`, num diretório temporário de nome gerado, sem shell. Erro do FFmpeg (que traz trecho do arquivo e caminho) nunca sai: vira "Não foi possível converter a legenda".
- A porta de entrada do Transmission não abre (`port-forwarding-enabled` falso) e o RPC escuta só em `127.0.0.1`, com usuário e senha.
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
| gravação no banco dos arquivos | em lotes de 200 (limite de variáveis do SQLite) |

## Critérios de aceite

- Colar um magnet válido mostra um card em "Buscando o conteúdo"; ao chegarem os metadados, a lista de arquivos; nada é gravado de arquivo antes do "Baixar".
- Soltar um `.torrent` mostra a lista de arquivos na hora, sem o Transmission.
- "Baixar" mostra progresso, velocidade, tempo restante e pares; Pausar, Retomar e Cancelar funcionam (cancelar apaga o que já veio).
- Concluído, cada vídeo escolhido está na Entrada com a sugestão pelo nome do arquivo; o card diz quantos.
- Classificar liga as legendas do par; a pessoa pode marcar e desmarcar; as nunca usadas viram soltas quando o último vídeo do torrent sai da Entrada.
- Envio ou torrent que não cabe com a reserva volta 507 com a mensagem; abaixo da reserva só roda `probe`.
- Sem `TRANSMISSION_URL`, o resto do site funciona e o torrent aparece como indisponível.

## Casos de borda

- O mesmo hash pedido duas vezes ao mesmo tempo, ou com um card em andamento: um card só (a fila serial garante). Depois de `done`, `canceled` ou `failed`, adicionar de novo cria um card novo.
- O Transmission perde o torrent: o card vira `failed` ("O Transmission perdeu este torrent; adicione de novo"). Torrent ainda em `metadata` perdido também, porque o magnet não é gravado.
- A API reinicia no meio de um download: ao subir, o `reconcile` casa pelo info hash e o card volta a andar; um torrent em `delivering` é reentregue.
- A entrega é idempotente e atômica: só age em `delivering`, pula vídeo já ligado a uma linha da Entrada e grava as linhas da Entrada, `incoming_id`, as atividades e o estado `done` numa transação. Arquivo ausente: `failed` com "Arquivo ausente: <nome>".
- `.torrent` só da versão 2: recusado com a orientação de usar o link magnético.
- Torrent só com legendas escolhidas: viram soltas na entrega.
- Legenda cujo arquivo sumiu: o classify segue (200) e a faixa não nasce, com aviso no log.
- Legenda em windows-1252, com BOM ou `.ass` com estilo: lida (UTF-8 estrito, senão windows-1252), convertida; acima de 2 MB: travada.
- A mesma legenda serve a mais de um vídeo do torrent; a solta continua na lista depois de ligada.

## Volta (rollback)

Parar o serviço, restaurar a cópia do banco gravada pelo `friend-cine.sh update` em `DATA_DIR/backups/` e voltar o clone ao commit anterior; as três tabelas somem com a restauração. Sem `TRANSMISSION_URL` no `.env`, o torrent fica desligado sem mexer em código. O caminho de volta não foi ensaiado.

## Melhorias futuras e o que ficou de fora

Ver [backlog](../backlog.md#torrent-e-legendas-soltas). Fora desta entrega, de propósito:

- **Torrent só da versão 2:** só por link magnético (o `btmh` é aceito).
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
| **GET cego a rastreador ou webseed.** A API não faz a busca; o Transmission faz, a mando de quem enviou o magnet ou o `.torrent` (`announce`, `url-list`) | com o torrent aberto a todos, alguém pode apontar um rastreador `http` para um endereço da rede interna | o magnet é reduzido a `xt`, `dn` e 10 rastreadores `http`, `https` ou `udp`; o resto fica com um firewall de saída no servidor que impeça o Transmission de falar com a rede interna |
| **Rastreador `http` ou `udp` aponta para host interno** | mesmo ponto | mesmo: firewall de saída |
| **Torrent órfão no Transmission** quando o `torrent-add` do magnet estoura o prazo (15 s) depois de o Transmission já ter adicionado | o hash é desconhecido, então nada o limpa nem o limita a 1 KB/s (o limite vem numa segunda chamada); a API apaga o card e o torrent fica no Transmission | prazo curto por chamada e limpeza do que a API acabou de adicionar quando é o `torrent-set` que falha; um órfão aparece na lista do Transmission e se remove à mão (`transmission-remote`) |
| **`realpath` só em parte.** A leitura das legendas e o DELETE das soltas conferem o caminho real dentro de `torrents/<id>/`; a entrega do torrent e o move do vídeo no classify conferem só por texto (`resolveInside`) | só importa se algo criar link simbólico ou junção na pasta do torrent; o Transmission não materializa links vindos dos metadados | pasta de dados só com o usuário do Friend Cine e o Transmission; ver o backlog para estender a conferência |
| **Janela entre a conferência e o uso do arquivo (TOCTOU).** `realInside` devolve o caminho real, mas a leitura e o `rm` usam o caminho léxico | dá para trocar o arquivo por um link entre as duas chamadas | só vale para quem já escreve em `torrents/` com o mesmo usuário do servidor, então não muda quem pode o quê; aceito e documentado |
| **Idioma pelo nome do arquivo.** `It.2017.srt` vira `ita`; só valem os códigos ISO conhecidos; a lista não tem `ice`, `msa`, `nob`, `glg` | idioma errado ou `und` | o idioma e o rótulo são editáveis ao ligar a solta no editor; ampliar a lista quando aparecer |
| **Legenda UTF-16 com BOM** cai em windows-1252 | texto ilegível | a pessoa vê no editor e envia outra; converter para UTF-8 antes |
| **`.ass` sem tempo limite no FFmpeg** | um arquivo patológico prende o processo | demuxer fixo e protocolo `file`; legenda até 2 MB; ver o backlog |
| **A lista de "Legendas soltas" só carrega ao abrir a página** | soltas criadas depois (torrent concluído, classify) só aparecem ao recarregar a página | erro de carga mostra "Tentar de novo"; recarregar junto com os torrents está no backlog |
| **Sem anúncio por leitor de tela ao ligar a solta no editor** | só o foco volta ao botão | o painel mostra a faixa nova na lista |
| **Reserva de disco do envio checada na criação, não durante o crescimento** | um envio que passa do declarado, ou dois criados no mesmo instante, passam da reserva | a reserva é folga de 10 GB (guarda macia, não cota) |

## Roteiro do deploy e conferência no servidor real

Nada disto roda sem o ok do dono. É o roteiro e a lista do que só o servidor real mostra.

1. Anotar o commit em execução e a revisão em que o banco está (linha de log do boot: `Preparando o banco de dados…`); o `friend-cine.sh update` já grava a cópia do banco em `DATA_DIR/backups/` antes de mudar o código.
2. `scripts/friend-cine.sh update`: aplica a migração `0006_torrent` no boot (três tabelas novas; nenhum dado existente muda). Esperado no log: a migração da revisão anotada para `0006_torrent`. Na `main`, a `0005` é outra migração; a ordem final se confere na junção dos ramos, antes do deploy.
3. `scripts/friend-cine.sh torrent`, depois `scripts/friend-cine.sh restart`.
4. **Volta:** ver "Volta (rollback)".

**Conferir no servidor real (Transmission), antes de dar por pronto:**

- Magnet: o `torrent-add` com `paused: false` mais `downloadLimit: 1` só busca os metadados e **não** grava dado de arquivo antes do "Baixar" (listar `DATA_DIR/torrents/<id>/` logo depois de `choosing`); se gravar, trocar a estratégia (por exemplo, todos os arquivos `files-unwanted` assim que os metadados chegam) na implementação do motor, sem mexer nas rotas.
- A pré-alocação: `preallocation: 0` realmente não reserva o tamanho final (comparar `livre` antes e durante o download com o `GET /disk`), senão o compromisso conta o espaço duas vezes.
- Permissões: a API consegue mover (`classify`) e apagar (descarte, cancelar, limpeza) o que o Transmission grava, e o `settings.json` fica com o dono certo; o `ratio-limit: 0` faz o Transmission parar de semear mesmo com a API parada.
- Arquivo incompleto com `.part` e a pasta `DATA_DIR/torrents/<id>/` por torrent; arquivo de uma pasta do torrent que cruza peças (arquivos não escolhidos criados pelo Transmission) sai na limpeza.
- Fila: dois downloads ao mesmo tempo e o terceiro em `queued`; a porta não abre (nenhuma regra de firewall nova; `ss -ltn` mostra só `127.0.0.1:9091`).
- Reiniciar a API no meio de um download: o card volta a andar pelo info hash.
- Disco: um envio de teste maior que o livre menos a reserva volta 507 com a mensagem; com o disco abaixo da reserva a Fila mostra a faixa e os jobs de conversão esperam.
- `friend-cine.sh torrent` no Alpine real: nome do pacote (`transmission-daemon`), caminho de `/usr/bin/transmission-daemon` e a opção `--config-dir`.
- Versão do FFmpeg do Alpine: o `-f ass` e `-protocol_whitelist file` na conversão de `.ass` (testar um `.ass` e um `.ssa`).
- Corpo de uns 13 MB no RPC: um `.torrent` grande (10 MB) em base64 passa no `torrent-add`; o limite do `rpc` do Transmission não o recusa.
- 403 do Transmission: com `rpc-whitelist` o RPC pode recusar o acesso (a API mostra "O Transmission recusou o acesso deste servidor"); conferir que `127.0.0.1` passa.
- O `settings.json` com a senha regravada em hash: o Transmission troca a senha em texto por hash ao subir; rodar `friend-cine.sh torrent` de novo não pode quebrar o login (o `.env` mantém a senha em texto).
