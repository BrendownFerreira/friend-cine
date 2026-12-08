# ADR: Torrent pelo Transmission, comandado pela API

- **Status:** Aceito (2026-12-07)
- **Contexto de produto:** [torrent na Entrada](../features/torrent.md); desenho em `docs/design/2026-12-07-torrent-na-entrada-design.md`

## Contexto

O dono quer trazer um filme para o Friend Cine por `.torrent` ou link magnético, sem baixar no computador e subir de novo, e quer que o servidor nunca fique sem espaço por causa de um envio, torrent ou conversão. O site não tem login, o servidor de produção é um Alpine com disco de 491 GB, e o desenvolvimento acontece no Windows, sem Transmission.

## Decisão

1. **Transmission no servidor, comandado pela API por RPC.** Um cliente de torrent maduro roda como processo à parte (RPC só em `127.0.0.1`; a porta de pares, 51413, escuta no servidor e só não é aberta no roteador; sem semear). A API fala com ele pelo RPC JSON com o `fetch` do Node, sem dependência npm nova. Atrás da interface `TorrentEngine`: há a implementação do Transmission, a indisponível (sem `TRANSMISSION_URL` a API sobe sem torrent) e uma falsa para testes.
2. **Leitor de bencode próprio** (`apps/api/src/torrent/bencode.ts`) para o `.torrent`, com limites de profundidade, nós, tamanho de inteiro e arquivos. A API lê o `.torrent` e calcula o info hash sozinha, o que permite mostrar os arquivos e deixar escolher sem o Transmission ter gravado nada.
3. **Fila serial dentro do serviço** para tudo que muda estado e fala com o motor (adicionar, baixar, pausar, retomar, cancelar, dispensar). Sem índice único no info hash: a conferência de duplicado e a checagem de disco do "Baixar" ficam sob a mesma fila.
4. **Reserva de disco de 10 GB** (`DISK_RESERVE_GB`), numa única regra para envio, torrent e conversão: cabe quando `livre − compromisso − tamanho novo ≥ reserva`. O compromisso soma o que falta dos envios (tamanho declarado menos o recebido) e dos torrents (`chosen_size − downloaded`). Envio e "Baixar" que não cabem voltam 507 `INSUFFICIENT_STORAGE`; com `livre` abaixo da reserva a fila de conversão só começa jobs `probe`.
5. **Entrega pela linha da Entrada.** Concluído, cada vídeo escolhido vira uma linha da Entrada apontando para `torrents/<id>/…` (o arquivo fica onde baixou), e as legendas do torrent aparecem na própria linha do vídeo, escolhidas arquivo a arquivo no classify (`subtitleFileIds`).

## Alternativas consideradas

| Alternativa | Por que não |
|---|---|
| WebTorrent dentro da API | divide o processo com o site e as salas; a retomada fica por conta da API; traz um módulo nativo de WebRTC (`node-datachannel`) que no Alpine pode precisar compilar |
| Peça em Go (a trabalhadora do backlog) | a arquitetura das peças em Go ainda não foi refinada; a interface `TorrentEngine` deixa a troca possível depois |
| Biblioteca npm de cliente RPC do Transmission | dependência nova para umas poucas chamadas JSON; o `fetch` basta e a API controla as mensagens de erro e o que entra no log |
| Biblioteca npm para ler `.torrent` | dependência em código que lê entrada de qualquer pessoa; o formato é pequeno e um leitor estrito com limites cabe em pouco código, com testes |
| Concorrência por índice único no info hash | o mesmo hash precisa poder voltar depois de concluído, cancelado ou com erro; a fila serial resolve dentro do processo (uma API por banco) |
| Reserva só no envio | o torrent e a conversão também gravam; o compromisso precisa ver os três |
| Janela própria para classificar o vídeo do torrent | a Entrada já é a janela de classificar; as legendas entram como uma seção da linha |

## Consequências

- Um serviço a mais no servidor (`friend-cine-torrent`, OpenRC), instalado e configurado por `scripts/friend-cine.sh torrent`.
- O Transmission passa a gravar em `DATA_DIR/torrents/`; a API precisa mover e apagar o que ele grava.
- Três tabelas novas (`torrents`, `torrent_files`, `loose_subtitles`) e uma rota nova de disco (`GET /api/v1/disk`).
- O progresso chega pelo canal de tempo real da Fila (`/jobs`), com a API lendo o motor a cada 2 s e só com torrent em andamento.
- O `.torrent` fica em `torrents/<id>.torrent` e só vai ao Transmission no "Baixar": com ele nada é baixado antes da escolha. No magnet a API usa o Transmission para buscar os metadados: o `torrent-add` vai em andamento, com todos os arquivos marcados, e só depois ganha o limite de 1 KB/s; a API o pausa ao chegarem os metadados, então pode haver um pouco de dado gravado antes da escolha.

## Trade-offs

- **Processo à parte contra processo único:** ganha-se isolamento e a retomada do Transmission; paga-se um serviço a mais para instalar e vigiar.
- **Leitor próprio contra biblioteca:** ganha-se controle dos limites e nenhuma dependência; paga-se manter o leitor. Torrent só da versão 2 não entra (nem `.torrent` nem magnet só com `btmh`); o híbrido entra pelo `btih`.
- **Fila serial contra índice único:** simples e correto com uma API por banco; não serve a duas APIs no mesmo banco.
- **Reserva como folga contra cota:** a checagem acontece na criação do envio e no "Baixar", não durante o crescimento; dois envios criados no mesmo instante passam pela mesma checagem. A folga de 10 GB absorve a diferença.
- **Torrent aberto a todos:** coerente com o envio e sem login, mas o Transmission faz buscas de saída a mando de quem envia o link (ver os limites em [torrent](../features/torrent.md#limites-e-riscos-conhecidos)); o mitigador é um firewall de saída no servidor.

## Impacto de migração

Migração `0006_torrent` (MariaDB e SQLite, escrita à mão): cria as três tabelas e estende o que a Atividade aceita (`torrent`, `download`); nenhum dado existente muda. Na `main` a `0005` é outra migração, então a ordem final se confere na junção. A volta é restaurar a cópia do banco gravada pelo `update` e voltar o clone ao commit anterior. No SQLite, trocar o arquivo resolve. No MariaDB a restauração sozinha não basta: o dump não derruba as tabelas novas, e um novo deploy daria 1050 (`Table 'torrents' already exists`); é preciso `DROP TABLE torrent_files, loose_subtitles, torrents;` (nessa ordem, por causa das chaves estrangeiras) antes de restaurar. A `0006` não é reaplicável no MariaDB (DDL fora de transação): se falhar no meio, restaurar a cópia; `migrate resolve` só à mão. O passo a passo está em [torrent](../features/torrent.md#volta-rollback).

## Implicações futuras

- Trocar o motor (a peça em Go, outro cliente) é implementar `TorrentEngine`, sem mexer em rotas, Entrada nem telas.
- Duas APIs no mesmo banco pedem trocar a fila serial por trava no banco ou índice único com tratamento de duplicado.
- Ligar o torrent a login e permissão quando o site passar a ter contas.
- Conferir o caminho real (`realpath`) também na entrega e no move do vídeo, e dar tempo limite ao FFmpeg das legendas `.ass` (ver o [backlog](../backlog.md#torrent-e-legendas-soltas)).
