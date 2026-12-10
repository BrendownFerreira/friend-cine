# Referência de torrent por arquivo de origem

Estado: aprovado em 2026-12-10; construído.

## Por quê

Hoje o servidor guarda cada vídeo duas vezes: o arquivo como chegou (`originals/`, 269 GB) e a cópia que o player toca
(`media/`, 244 GB). O original fica para sempre porque é dele que saem as outras resoluções, as miniaturas e as legendas.

O dono quer poder soltar o original no futuro. Para isso o título precisa saber **de onde o original pode ser obtido de novo**:
qual torrent e qual arquivo dentro dele. Com essa referência guardada e conferida, o servidor de mídia fica só com o que toca,
e o original vira algo que se busca quando for preciso (gerar outra resolução, consertar um título, repor um arquivo).

Nas palavras do dono (2026-12-10): "dessa forma, eu não precisaria manter o original em disco no futuro [...] eu poderia
facilmente ter manutenção caso um torrent pare, e caso precisar eu poderia obter novamente o original".

Hoje nada disso existe: o link magnético é descartado depois de usado, o arquivo classificado não aponta para o torrent de
onde veio, e a tela de editar título não mostra origem nenhuma.

## Decisões do dono (2026-12-10)

1. Escopo desta entrega: "Só a referência": guardar, mostrar no card, editar e conferir pelo tamanho. Baixar o original de
   novo e soltar o original do disco são as duas frentes seguintes.
2. Acervo atual: "Recuperar e completar à mão": o que veio por torrent é recuperado do que o banco já guarda; o resto fica
   vazio para preencher pelo card.
3. Edição manual: "Consultar o torrent": o servidor busca a lista de arquivos do torrent, sugere o arquivo de tamanho igual
   ao original e marca como conferido.
4. Link de rastreador privado: "Guardar como veio": o link fica completo no banco e aparece no card para quem tem a
   permissão de gerenciar torrents.

## Objetivos

- Toda origem que entra por torrent (link ou `.torrent`) nasce com a referência preenchida e conferida, sem passo manual.
- Um torrent com vários arquivos (temporada inteira) é uma referência só, ligada a cada episódio pelo arquivo dele.
- Na tela de editar título, quem gerencia torrents vê, informa, troca e remove a referência de cada arquivo: filme, episódio
  avulso e pacote.
- A marca "conferido" é provada pelo servidor: o tamanho do arquivo **medido no disco** é igual ao declarado no torrent.
  É ela que no futuro vai autorizar soltar o original.

## Fora desta entrega

- Baixar o original de novo pela referência.
- Apagar o original mantendo o título.
- Informar a referência enviando um `.torrent` pelo card (pelo card, só link magnético; o `.torrent` continua valendo na
  Entrada, onde a referência nasce sozinha).
- Referência para itens que estão na Entrada (ela nasce no classificar).
- Aviso automático de torrent sem ninguém semeando.

## O que não pode acontecer

- O link completo aparecer para quem não tem a permissão `torrent.manage`, ou ir para log ou registro de atividade: link de
  rastreador privado carrega a chave pessoal de quem baixou. O registro de atividade guarda só o código e o nome.
- Uma referência ficar "conferida" por informação vinda do navegador, ou por comparar o torrent com ele mesmo (o `size`
  da origem que veio de torrent é o tamanho declarado, não o medido).
- A consulta de um link apagar ou atrapalhar um download em andamento ou um arquivo esperando na Entrada.
- O link sair por outra rota: ele não entra em `TitleDetail`, em `TorrentSchema` nem nos eventos `torrents:*`.

## Formas consideradas

1. **Ligar a origem ao torrent baixado (`torrent_files`).** Curta, mas o torrent baixado é registro de operação (fila,
   estados, cancelar). Referenciar um título antigo pediria um download falso, e editar o link mexeria no histórico.
2. **Link como texto em cada origem.** Fácil de editar, mas uma temporada vira oito cópias do mesmo link.
3. **Referência própria em duas tabelas (escolhida).** Um torrent de referência por código, e uma ligação por arquivo de
   origem. Serve para filme, episódio avulso e pacote, aceita título antigo sem download, e editar o link uma vez vale
   para todos os arquivos dele.

## Dados

Migração `0013_referencia_torrent`, nos dois bancos.

`torrent_refs` (um por código de torrent):

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | inteiro | |
| `info_hash` | texto(64), único | hex minúsculo, o mesmo formato de `torrents.info_hash` |
| `name` | texto | nome do torrent |
| `magnet` | texto | link remontado: `xt` com o código em hex, `dn` limpo e até 10 `tr` http, https ou udp |
| `origin` | texto | `magnet`, `file`, `manual` ou `recovered` |
| `created_by`, `created_at`, `updated_at` | | |

`source_torrents` (uma por arquivo de origem):

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | inteiro | |
| `source_id` | inteiro, único | apaga junto com a origem |
| `ref_id` | inteiro | apaga junto com a referência |
| `file_index` | inteiro | posição do arquivo no torrent |
| `file_path` | texto | caminho do arquivo dentro do torrent |
| `file_size` | inteiro grande | tamanho declarado no torrent |
| `verified` | 0 ou 1 | 1 quando `file_size` é igual ao tamanho do arquivo da origem medido no disco na hora da ligação |
| `created_by`, `created_at`, `updated_at` | | |

Em `torrents`, coluna nova `magnet` (texto, opcional): o link do download, no mesmo formato. Para `.torrent` enviado, é
montado com o código, o nome e os rastreadores do arquivo; a leitura do `.torrent` (`bencode.ts`) passa a ler `announce` e
`announce-list`, com o mesmo filtro e o mesmo teto de 10.

A ligação vale para qualquer origem, original ou personalizada. A ligação some com a origem (cascata). A referência **não**
some quando fica sem ligações: guarda o link e os rastreadores para reaproveitar quando o mesmo código for informado de novo,
e não há rota para apagá-la nesta entrega. Isso também dispensa código de limpeza nos quatro caminhos que apagam origem.

## Como a referência nasce

- **Ao classificar um arquivo que veio de torrent** (`catalog/incoming.ts`): a leitura do vínculo, feita antes da
  transação, passa a trazer posição, caminho e tamanho do arquivo e o código, o nome e o link do torrent (hoje traz só os
  ids, e o vínculo se perde quando a linha da Entrada é apagada). Na transação que cria a origem, grava a referência (cria
  ou reaproveita pelo código) e a ligação. Depois de mover o arquivo, mede o tamanho no disco e marca `verified`.
  Torrent antigo sem `magnet` guardado usa `magnet:?xt=urn:btih:<código>&dn=<nome>`.
- **Recuperação do acervo**, uma vez só, na subida da API, com a marca gravada fora do registro de configurações que o
  admin edita. O caminho é a cadeia do registro de atividade: arquivo de `torrent_files` (nome e tamanho) → atividade de
  entrega do mesmo torrent → atividade do classificar da mesma linha da Entrada → item tocável → origem original dele.
  Ficam de fora os arquivos ainda na Entrada (ganham a referência ao classificar) e os descartados. Quando a cadeia não
  fecha mas existe uma única origem sem ligação com o mesmo tamanho, liga como **não conferido**. As referências
  recuperadas ficam com `origin = recovered` e link sem rastreadores. A subida registra quantas ligou e quantas ficaram
  de fora. O rendimento esperado é baixo: só o que entrou por torrent desde 2026-12-08 é recuperável.
- **Pelo card**, descrito abaixo.

## API

Contratos em `packages/shared`. Todas as rotas pedem `torrent.manage`.

- `GET /titles/:id/torrent-refs`: as referências do título, cada uma com suas ligações (origem, item tocável, temporada e
  episódio quando há, papel, caminho e tamanho no torrent, tamanho da origem, conferido), e a lista das origens do título
  sem referência.
- `POST /torrent-refs/lookup` com `{ magnet }`: devolve código, nome e a lista de arquivos (posição, caminho, tamanho).
  Se o banco já tem os arquivos desse código (`torrent_files` de um download anterior), responde por ele, sem o motor. Senão
  usa o motor só para os metadados (regras abaixo). O resultado fica guardado em memória por 10 minutos, por código.
- `POST /titles/:id/torrent-refs/link` com `{ magnet, links: [{ sourceId, fileIndex }] }`: liga uma ou várias origens ao mesmo
  torrent (o caso do pacote). Os arquivos vêm do resultado guardado da consulta ou do banco, nunca do pedido; sem eles,
  409 pedindo nova consulta. `verified` sai da comparação de tamanhos no servidor. Origem que já tem ligação é trocada.
- `PATCH /titles/:id/torrent-refs/:refId` com `{ magnet }`: troca o link (rastreadores, nome) mantendo o código. Código diferente: 409
  ("é outro torrent; refaça a ligação").
- `DELETE /sources/:id/torrent-ref`: desliga uma origem.

Cada mudança entra no registro de atividade com o código e o nome, sem o link. A atividade não ganha entidade nova (no
SQLite a lista fechada pediria recriar a tabela): ligar e desligar entram como mudança da origem, e editar o link como
mudança do título, por isso as duas rotas levam o título no caminho. `links[].sourceId` só aceita origens do
título informado.

### Consulta pelo motor

O motor não tem "só metadados": o torrent entra andando a 1 KB/s e, quando os metadados chegam, começa a baixar. Regras:

- Uma consulta por vez, com um conjunto de códigos "em consulta" conferido dentro da fila `serial` por adicionar link,
  adicionar `.torrent` e iniciar download; a consulta confere o banco e o conjunto também dentro da fila. Sem isso, um
  download do mesmo código iniciado durante a consulta seria apagado quando ela terminasse.
- A fila só é ocupada para adicionar e para remover; a espera (até 60 s) fica fora dela.
- Se o motor responde que já tinha o código (`duplicate`), a consulta **não remove nada**: responde que o torrent está em
  uso e pede para esperar.
- Pausa assim que os metadados chegam, como o `promoteToChoosing`; no fim, com resultado ou sem, remove com os dados e apaga
  a pasta, que é própria da consulta (`torrents/consulta-<código>`), nunca `torrents/<id>`.
- O código em consulta é anotado em disco; na subida da API, o que estiver anotado é removido do motor (queda no meio).
- A lista de arquivos passa pelos mesmos limites da Entrada (`MAX_FILES`, `uniquePath`), para posição e caminho baterem.

Motor indisponível: a consulta responde que o torrent não está disponível neste servidor; ver, editar link e desligar
continuam funcionando.

## Tela

Na edição do título (`admin/titulos/[id]`), uma seção "Origem dos arquivos", só para quem tem `torrent.manage`.

```
Origem dos arquivos

  O.Senhor.dos.Aneis.S02E01-02-03.1080p              3 arquivos
  código 8bb6e723…   [Copiar link] [Editar link]
    T2:E1   …S02E01.mkv   3,9 GB   conferido      [Trocar] [Desligar]
    T2:E2   …S02E02.mkv   3,4 GB   conferido      [Trocar] [Desligar]
    T2:E3   …S02E03.mkv   3,3 GB   conferido      [Trocar] [Desligar]

  Sem referência                                   [Informar link]
    T1:E1   original   462 MB
    T1:E2   original   461 MB
```

- **Filme ou título único:** um grupo com uma linha.
- **Série:** um grupo por torrent; pacote de temporada mostra todos os episódios dele, episódio avulso vira grupo de uma linha.
- **Informar link:** cola o link, o servidor consulta e mostra os arquivos do torrent ao lado das origens sem referência do
  título, já pareados pelo tamanho exato. O par pode ser ajustado ou desmarcado antes de confirmar; par de tamanho diferente
  é aceito e fica "não conferido".
- **Trocar:** o mesmo fluxo para uma origem só.
- **Recuperado sem rastreadores:** o grupo avisa que o link tem só o código e oferece "Editar link".

Usa os componentes da casa (`Section`, `Modal`, `MagnetField`, `Confirm`).

## Limites conhecidos

- Remover um título com "Remover do catálogo", ou trocar o original por envio, apaga a origem e a ligação. A referência
  fica guardada, mas ao classificar de novo a ligação precisa ser refeita pelo card (a consulta responde pelo banco).
- O link fica em texto no banco e nas cópias do banco. Em rastreador privado ele carrega a chave pessoal de quem baixou
  (decisão 4 do dono).
- Com dois downloads ativos, a consulta pode ficar na fila do Transmission e estourar os 60 s.
- "Conferido" prova o tamanho, não o conteúdo. A prova de conteúdo vem na frente de baixar de novo, quando o arquivo
  baixado puder ser comparado.
- A consulta depende de haver alguém semeando; torrent morto não confere.
- Link só da versão 2 do BitTorrent continua recusado, como na Entrada.

## Testes

- API: classificar de torrent cria referência e ligação conferida pelo tamanho medido (arquivo de tamanho diferente do
  declarado fica não conferido); consulta com código duplicado no motor não remove nada; download iniciado durante a
  consulta sobrevive ao fim dela; o link não aparece em `TitleDetail`, `TorrentSchema` nem nos eventos; pacote cria uma referência com várias ligações;
  recuperação segue a cadeia de atividade, pula descartados e itens na Entrada, liga por tamanho único como não conferido
  e é idempotente; consulta responde pelo banco sem tocar o motor; consulta pelo motor
  remove o torrent no fim e no estouro de prazo; ligar sem consulta dá 409; tamanho diferente fica não conferido;
  trocar link com outro código dá 409; apagar a origem apaga a ligação e mantém a referência; sem `torrent.manage` dá 403;
  o registro de atividade não leva o link.
- Web: seção escondida sem a permissão; pareamento por tamanho; estados conferido e não conferido; motor indisponível.
- Migração: sobe e desce nos dois bancos, com dados antigos.

## Documentação a atualizar

`docs/features/torrent.md`, `docs/features/web-telas.md`, `docs/features/api-catalogo.md`, `CHANGELOG.md`.

## Frentes seguintes (não desenhadas aqui)

1. Baixar o original de novo pela referência e devolvê-lo ao título, com prova de conteúdo.
2. Soltar o original do disco para títulos com referência conferida, e a orquestração de buscá-lo quando uma tarefa precisar.
