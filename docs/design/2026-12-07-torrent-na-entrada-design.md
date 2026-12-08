# Torrent na Entrada e reserva de disco

Data: 2026-12-07 · Status: aprovado pelo dono em 2026-12-07

## Por quê

Hoje, para pôr um filme no Friend Cine, alguém precisa ter o arquivo e enviá-lo pela Entrada, ou colá-lo na
pasta `importar/` do servidor. O dono quer uma terceira porta: mandar um `.torrent` ou colar um link
magnético e deixar o próprio servidor baixar, "ao invés de ir para upload". Antes de qualquer download, a
pessoa vê o que o torrent traz e escolhe os arquivos; depois, "baixar seria o nosso upload": o arquivo baixado
segue o mesmo caminho de guardar, classificar e converter. A tela é "focada no usuario final", com o torrent
apresentado como um card.

Junto, o dono pediu uma regra de disco cheio que valha para tudo o que grava no disco: "olhar para os envios,
antes do upload ou trabalho".

## Decisões do dono (2026-12-07, ao pé da letra no essencial)

- Aceitar arquivo `.torrent` e link magnético; "volta antes de qualquer coisa de download, as informações do
  que seriam baixados, a pessoa seleciona ali, por default so formatos de video conhecidos, ou legendas".
- "baixar seria o nosso upload, armazenar, e ser processado e etc."
- Quem pode usar: todos, como o envio hoje ("o projeto mesmo aberto agora no dominio é só para testes, e não
  autenticação, acho que para todos como é hoje").
- Regra de disco cheio antes do envio e do trabalho.
- Semear: para ao terminar o download.
- Porta: não abre; o cliente só faz conexões de saída.
- Legendas: "ligar ao video sozinho, e as que nao tem ter opção de ter legenda solta para associar, ou ate
  remover no editar item ou classificação e etc".
- Reserva de disco: 10 GB, ajustável no `.env`.
- Cliente: Transmission no servidor, comandado pela API (e não biblioteca dentro da API nem peça em Go).

## Metas, não-metas e antimetas

- Meta: torrent e link magnético na Entrada; conteúdo visto e escolhido antes de baixar; download entregue à
  Entrada como envio; legendas ligadas sozinhas ou guardadas como soltas; nenhuma gravação que estoure a
  reserva de disco.
- Não-meta: login ou permissão para torrent; busca de torrents na internet; semear; abrir porta no roteador;
  baixar arquivos que não são vídeo nem legenda; trocar o Transmission por outra coisa agora.
- Antimeta: gravar dado de arquivo antes do "Baixar"; arquivo pela metade entrar na Entrada; o servidor ficar
  sem espaço por causa de um envio, torrent ou conversão; credencial do Transmission em log, URL ou resposta;
  arquivo do torrent escapar da pasta de dados (nome com `../`).

## Restrições

- O site continua sem login; o torrent fica aberto a todos, como o envio.
- Servidor de produção: Alpine 3.24.4, Node v24.22.3, disco de 491 GB com 379 GB livres (lido por SSH em
  2026-12-07). O Transmission entra pelo `apk` e é ligado pelo `scripts/friend-cine.sh`; a instalação no
  servidor só acontece com o ok do dono, no deploy.
- Desenvolvimento no Windows sem Transmission: a API funciona sem ele (o torrent aparece como indisponível) e
  os testes usam um motor falso.
- Tabelas novas no banco: migração escrita à mão para MariaDB e SQLite, sem `db:migracao`. Testes de banco só no
  banco de teste local (`DB_TEST_*`); nunca subir a API com o `.env` da produção.
- Textos de tela em português; checkout com CRLF (editar preservando o fim de linha).
- A execução do plano de episódios pelo TMDB mexe em `apps/api/src/catalog/incoming.ts`, na Entrada e no
  editor; o torrent só começa com esse trabalho na main.

## Abordagens consideradas

1. **Transmission no servidor, comandado pela API (escolhida pelo dono).** Cliente maduro, que já sabe
   retomar, enfileirar, parar de semear e não abrir porta, e cujo peso fica fora do processo do site. Custo:
   um serviço a mais para instalar e configurar no servidor.
2. **Biblioteca dentro da API (WebTorrent 3).** Um processo só, mas divide o processo com o site e as salas,
   a retomada fica por nossa conta, e traz um módulo nativo de WebRTC (`node-datachannel`, via
   `webrtc-polyfill`) que no Alpine pode precisar compilar. Não escolhida.
3. **Peça em Go** (a trabalhadora do backlog). Fica para quando a arquitetura das peças em Go for refinada.

O motor fica atrás de uma interface pequena na API, para trocar por outro (inclusive a peça em Go) sem mexer
nas rotas, na Entrada nem nas telas.

## Desenho

### Reserva de disco (vale para envio, torrent e conversão)

- `DISK_RESERVE_GB` no `.env`, padrão `10`. A API mede o espaço livre de `DATA_DIR` com `statfs`, como a rota
  de métricas já faz (`apps/api/src/routes/metrics.ts:37`).
- **Compromisso:** o espaço que já está prometido e ainda não foi gravado: o que falta dos envios em curso
  (tamanho declarado menos o recebido) e o que falta dos torrents escolhidos e não concluídos.
- **Cabe** quando `livre − compromisso − tamanho novo ≥ reserva`.
- **Envio:** conferido na criação do envio (`onUploadCreate`, `apps/api/src/uploads/tus.ts:197-207`), com o
  tamanho declarado. Não cabendo, recusa antes de receber qualquer byte, com status 507 e a mensagem "Sem espaço
  no servidor: faltam 3,2 GB (o servidor guarda 10 GB de reserva)". A Entrada já mostra a mensagem do servidor na
  linha do envio.
- **Torrent:** conferido no "Baixar" com o tamanho escolhido; o card já mostra o espaço livre e desabilita o
  botão quando não cabe, com o mesmo motivo. O servidor confere de novo ao receber.
- **Conversão:** com o livre abaixo da reserva, a fila não pega jobs que gravam (todos os tipos menos `probe`)
  e eles esperam como `queued` (`apps/api/src/jobs/queue.ts:340-351`); voltam sozinhos quando o espaço volta.
  Nenhum estado novo de job. A Fila mostra uma faixa "Conversões paradas: pouco espaço no disco (12 GB livres,
  reserva de 10 GB)".
- **Rota nova:** `GET /api/v1/disk` → `{ free, total, reserve, committed }` em bytes, para o card do torrent e a
  faixa da Fila.

### Motor de torrent

- **Interface na API** (`TorrentEngine`): adicionar por magnet ou por conteúdo de `.torrent`; ler os metadados
  (nome, arquivos com caminho e tamanho); escolher arquivos e começar; pausar; retomar; remover com ou sem os
  dados; ler o progresso (baixado, velocidade, pares, tempo restante, estado, erro). Implementações: Transmission
  (RPC) e uma falsa para testes e para rodar sem Transmission.
- **Transmission (RPC):** `TRANSMISSION_URL`, `TRANSMISSION_USER` e `TRANSMISSION_PASSWORD` no `.env`; sem
  `TRANSMISSION_URL`, a API sobe sem torrent e a rota de torrents responde que o recurso está indisponível. As
  credenciais nunca saem em log, URL nem resposta.
- **Configuração do Transmission** (escrita pelo `friend-cine.sh`): RPC só em `127.0.0.1`, com usuário e
  senha; pasta de download dentro de `DATA_DIR/torrents`; sem encaminhamento de porta (`port-forwarding-enabled`
  falso: nada de UPnP nem NAT-PMP); dois downloads ao mesmo tempo, os outros na fila; arquivo incompleto com
  sufixo `.part`; permissões que deixem a API mover e apagar o que ele grava.
- **Nada baixado antes do "Baixar":** o `.torrent` é lido pela API, sem o Transmission. O magnet vai ao
  Transmission só para buscar os metadados; quem constrói confere no Transmission real como isso acontece sem
  gravar dado de arquivo (por exemplo, todos os arquivos marcados como não desejados até a escolha).
- **Parar de semear:** ao concluir, a API tira o torrent do Transmission mantendo os arquivos. A partir daí,
  os arquivos são só da API.
- **Retomar:** o Transmission guarda o próprio estado; ao subir, a API casa os torrents do banco com os do
  Transmission pelo info hash e retoma o acompanhamento.

### Dados (tabelas novas)

- `torrents`: id, info hash (com índice, não único), nome, origem (`magnet` ou `file`), estado
  (`metadata`, `choosing`, `queued`, `downloading`, `paused`, `delivering`, `done`, `failed`, `canceled`),
  tamanho total, tamanho escolhido, mensagem de erro, quem adicionou, dispensado em (data, nulo enquanto
  visível), datas.
- `torrent_files`: torrent, índice no torrent, caminho, tamanho, tipo (`video`, `subtitle`, `other`), escolhido,
  e o item da Entrada que ele virou (para vídeo entregue).
- `loose_subtitles` (legendas soltas): caminho em `DATA_DIR`, nome original, idioma sugerido, tamanho, torrent de
  origem (opcional), data.
- **Ciclo do card (decisão minha, a conferir):** o card é estado do servidor, visto por todos. Concluído,
  cancelado ou com erro, ele fica visível até alguém dispensar; dispensar some com ele para todos (grava
  "dispensado em"). A linha nunca é apagada: ela liga arquivos, legendas soltas, limpeza da pasta e Atividade.
- O mesmo info hash adicionado enquanto um torrent com ele está em andamento (`metadata` até `delivering`)
  devolve esse card. Depois de concluído, cancelado ou com erro, adicionar de novo cria um card novo (baixar de
  novo é escolha de quem adiciona). A conferência é feita na mesma transação que cria a linha.

### Fluxo

1. **Entrar:** na Entrada, a área de arrastar aceita `.torrent` (até 10 MB, decisão minha) e o manda
   para o torrent em vez do envio; o botão "Colar link magnético" abre um campo. Só aceita `magnet:?` com
   `xt=urn:btih:` ou `xt=urn:btmh:`; o resto é recusado com a mensagem do motivo.
2. **Ler:** o card aparece com "Buscando o conteúdo do torrent…". Magnet sem ninguém compartilhando: o card diz
   "Ninguém compartilhando agora; continuo procurando" e pode ser cancelado.
3. **Escolher:** o card lista os arquivos (pastas como árvore), com tamanho. Vídeo (`VIDEO_EXT`,
   `apps/api/src/catalog/scanner.ts:11`) e legenda (`.srt`, `.ass`, `.ssa`, `.vtt`) vêm marcados; vídeo com
   `sample` no nome vem desmarcado. Os outros arquivos aparecem apagados, com "Não usado pelo Friend Cine", e não
   dá para marcar (decisão minha: só vídeo e legenda chegam ao servidor). O rodapé mostra o tamanho escolhido e o
   livre no disco, com "Cancelar" e "Baixar".
4. **Baixar:** o card mostra progresso, velocidade, tempo restante e pares, com pausar, retomar e cancelar
   (cancelar apaga o que já veio). O progresso chega pelo canal de tempo real que a Fila já usa (`/jobs`), num
   evento próprio, sem a tela perguntar de tempos em tempos.
5. **Entregar:** concluído, cada vídeo escolhido vira um item da Entrada com o caminho dentro de
   `DATA_DIR/torrents/<id>/`, conferido com `resolveInside`, e a sugestão pelo nome do arquivo, como o envio
   (`insertIncoming`, `suggestFromFilename`, `apps/api/src/catalog/incoming-store.ts:25-31`). Uma temporada vira
   um item por episódio. As legendas vão para a etapa seguinte. O card mostra "2 vídeos na Entrada" e some ao ser
   dispensado.
6. **Legendas:**
   - **Par automático:** ao classificar um vídeo vindo de torrent, viram faixas dele as legendas do mesmo
     torrent com o mesmo nome base (`Filme.mkv` e `Filme.pt-BR.srt`, `Filme.srt`); se o torrent tem um vídeo só,
     todas as legendas dele são desse vídeo. O idioma sai do nome (`pt-BR`, `pt`, `por`, `en`, `eng`, `es`,
     `spa`…); sem idioma reconhecível, fica `und`. A faixa nasce pelo mesmo caminho das legendas enviadas pelo
     editor (`addSubtitle`, `packages/shared/src/api/routes.ts:348-352`; modelo `SubtitleTrack`,
     `apps/api/prisma/schema.prisma:254-273`).
   - **Na classificação:** a janela de classificar um vídeo de torrent lista todas as legendas do mesmo torrent:
     as do par marcadas, as outras desmarcadas, e as já usadas por outro vídeo desmarcadas com "já usada em
     T1:E1" (a mesma legenda pode servir a mais de um vídeo). A pessoa marca e desmarca à vontade.
   - **Quando vira solta (decisão minha, a conferir):** enquanto houver vídeo do torrent na Entrada, as
     legendas continuam sendo "do torrent" e aparecem na classificação de cada vídeo dele. Quando o último vídeo
     do torrent sai da Entrada (classificado ou descartado), as que nunca foram usadas viram soltas. Torrent em
     que só legendas foram escolhidas: viram soltas na entrega.
   - **Soltas:** a Entrada ganha a seção "Legendas soltas", com apagar; o editor do item, na parte de legendas,
     ganha "Usar uma legenda solta", que liga a legenda escolhida à fonte com idioma e rótulo editáveis.
   - **`.ass` e `.ssa` (decisão minha, a conferir):** o `addSubtitle` de hoje só aceita `.srt` e `.vtt`
     (`apps/api/src/media/service.ts:300-301`). As `.ass`/`.ssa` do torrent viram WebVTT pelo FFmpeg, sem o
     estilo, com "(sem estilo)" no rótulo, como já acontece com a legenda ASS embutida no vídeo
     (`apps/api/src/media/probe.ts:146`). O limite de 2 MB por legenda continua; legenda maior aparece no card
     desmarcada e sem poder marcar, com "Maior que 2 MB".
7. **Limpar:** a pasta `DATA_DIR/torrents/<id>/` é apagada quando não sobra nela vídeo esperando na Entrada nem
   legenda solta (a legenda usada já foi convertida para a pasta de mídia do vídeo); arquivos não escolhidos que
   o Transmission tenha criado (pedaço que cruza arquivos) saem junto.

### Pontos de atenção para quem constrói

- Descartar um vídeo de torrent na Entrada: a lista de pastas de onde o descarte apaga
  (`apps/api/src/catalog/incoming.ts:194`) precisa aceitar `torrents/`.
- O 507 do envio precisa sair no corpo JSON da API: o `tus` troca erro 5xx por "Erro interno" quando o corpo não
  vem nesse formato (`apps/api/src/uploads/tus.ts:189-195`).
- Pré-alocação do Transmission: ou desligada, ou o compromisso desconta o que já foi alocado, senão o espaço é
  contado duas vezes.
- Envio sem tamanho declarado (adiado no `tus`) é recusado: o site sempre declara, e sem tamanho não há como
  conferir a reserva (decisão minha).

### Atividade

- Torrent adicionado, baixado e cancelado entram na Atividade, com o nome e o tamanho escolhido (entidade nova
  `torrent` em `ActivityEntity`, `packages/shared/src/domain/enums.ts:47-50`). Cada vídeo entregue entra como
  item novo da Entrada, como o envio. O link magnético inteiro não vai para a Atividade (traz rastreadores); vai
  o info hash.

## Por onde se grava no disco (cada entrada e a regra dela)

| Entrada | Tipo | Regra de espaço |
|---|---|---|
| criação de envio (`tus`) | REST | confere com o tamanho declarado; recusa com 507 |
| envio de arquivo próprio ou troca da original pelo editor (mesmo `tus`) | REST | a mesma conferência |
| "Baixar" do torrent | REST | confere com o tamanho escolhido; recusa com 507 |
| download em curso no Transmission | serviço | já contado no compromisso desde o "Baixar" |
| entrega do torrent à Entrada | interno | não grava de novo (o arquivo fica onde baixou) |
| classificar (mover para o acervo) | REST | mesmo disco: mover não ocupa espaço novo |
| jobs da fila (vídeo, áudio, legenda, miniaturas, prévia) | fila | não começa abaixo da reserva; `probe` segue |
| legenda enviada pelo editor (`addSubtitle`) | REST | pequena; fica fora da regra (decisão minha) |
| pasta `importar/` | varredura | o arquivo já está no disco; fica fora da regra |

## Ordem de construção

1. Começa quando a execução dos episódios estiver na main (ela mexe em `incoming.ts`, na Entrada e no editor).
2. Tarefas em sequência, numa sessão: reserva de disco (API e faixa da Fila); motor com a implementação falsa,
   tabelas e rotas; Transmission real; entrega à Entrada; legendas (par, classificação, soltas, editor); telas da
   Entrada (card, magnet, escolha, progresso); `friend-cine.sh` com a instalação e a configuração do Transmission.
3. As telas novas (card do torrent, campo do magnet, seção de legendas soltas, faixa da Fila, peça de legenda
   solta no editor) passam por uma rodada própria de desenho e conferência de tela, seguindo
   `docs/design/2026-12-05-web-sistema-visual.md`, conferidas no modo mock (`web-mock`) em 1280 e 390 px.

## Fica para quem constrói

- Visual do card e das outras telas, dentro do sistema visual.
- De quanto em quanto tempo a API lê o progresso do Transmission e envia à tela.
- Biblioteca para ler o `.torrent` (ou leitura própria do bencode), conferida antes de instalar.
- Como buscar os metadados do magnet sem gravar dado de arquivo, conferido no Transmission real (ver "Motor").

## O que foi conferido (retrato `0df2522`)

- A Entrada recebe pelo envio (`tus`, arquivos em `DATA_DIR/incoming/<id>`, `tus.ts:208-212`) e pela pasta
  `importar/`, varrida pela API (`scanner.ts:12`, `48-79`), que só pega extensões de vídeo (`scanner.ts:11`).
- A varredura espera o tamanho repetir e o arquivo destravar (`scanner.ts:31-45`, `66`); no Linux, arquivo aberto
  não trava, e o Transmission pode reservar o tamanho final: por isso o torrent entrega direto, sem a varredura.
- `IncomingFile` não tem origem (`schema.prisma:320-332`): a ligação com o torrent fica em `torrent_files`.
- Legenda só entra pelo editor, por fonte (`addSubtitle`); não existe legenda solta hoje.
- `statfs` de `DATA_DIR` já é usado em `metrics.ts:37`; não há regra de espaço no envio nem na fila.
- Estados de job: `queued`, `running`, `done`, `failed`, `canceled` (`enums.ts:28`).
- WebTorrent 3 (opção não escolhida): Node ≥ 22, depende de `webrtc-polyfill` → `node-datachannel`, módulo nativo
  com binário pronto ou compilação (`npm view`, 2026-12-07).
