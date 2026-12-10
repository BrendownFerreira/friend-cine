# Usuário de serviço por peça

Estado: aprovado pelo dono em 2026-12-10 ("Aprovo, pode seguir") e construído. Na construção mudou em relação à proposta: o servidor de vídeo não entra no grupo de `FCINE_USER` (leria o `.env` da API); em vez disso `DATA_DIR` fica em 751, atravessável sem listar. A troca de dono da árvore inteira só acontece na primeira vez.

## Por quê

Na produção os três serviços (API, servidor de vídeo e torrent) rodam como root: a implantação entra por SSH
como root e o serviço herda quem chamou o script. Uma falha em qualquer um deles vira acesso total à máquina.
Tirar do root à mão resolve só aquele servidor e dá trabalho de novo na próxima instalação. O pedido do dono
(2026-12-10): um padrão de usuário, configurável no `.env`, em que o script de cada peça prepara, configura
e dá as permissões, documentado, de modo que a peça já rode certo junto das outras ou sozinha em outra máquina.

Decisão do dono (2026-12-10): "Um por peça". O servidor de vídeo tem usuário próprio e só lê a mídia.

## Objetivos

- Nenhum serviço do Friend Cine roda como root no Linux.
- Cada peça tem a sua chave no seu `.env`, com valor de fábrica, e o seu comando de preparo.
- O preparo pode rodar quantas vezes quiser e só faz o que falta.
- Instalar e atualizar chamam o preparo sozinhos: quem instala do zero não precisa saber dele.
- O servidor de vídeo não precisa conhecer a API para se preparar: serve para a peça instalada em outra máquina.

## Fora desta frente

- macOS (o launchd já roda como o usuário da sessão, sem root) e Windows.
- Endurecer o serviço além do usuário (cgroups, `ProtectSystem` do systemd, contêiner).
- Separar o torrent num terceiro usuário: ele grava os downloads que a API move, então divide o usuário dela.
- Renomear `data/integracao`.

## O que faria desta frente um fracasso

- Um serviço não subir depois do preparo por falta de permissão num arquivo que ninguém listou.
- O preparo mexer em permissão de arquivo que não é do Friend Cine.
- Quem instala no próprio computador, sem root, passar a precisar de root.

## Caminhos considerados

1. **Um usuário por peça, o vídeo só com leitura (escolhido).** Custa um grupo e um cuidado com permissões.
2. **Um usuário só para tudo.** Mais simples, mas o servidor de vídeo ficaria com escrita sobre a mídia.
3. **Tirar do root à mão na produção.** Não deixa padrão nem documentação; descartado pelo dono.

## Como fica

### Chaves

| Peça | Arquivo | Chave | Valor de fábrica |
|---|---|---|---|
| API e torrent | `.env` da raiz | `FCINE_USER` | `friend-cine` quando quem instala é root; senão, o usuário que chamou (como hoje) |
| Servidor de vídeo | `apps/media/.env` | `MEDIA_USER` | `friend-cine-media` quando quem instala é root; senão, o usuário que chamou |

Com a chave escrita, vale o que está escrito. A API e o Go ignoram essas chaves: só os scripts as leem.
Nome aceito: letras minúsculas, números, `_` e `-`, começando por letra. `root` é recusado.

### Quem é dono de quê

| O quê | Dono | Modo |
|---|---|---|
| Código (a pasta do projeto, `node_modules`, `dist`, o binário do Go) | root | leitura para todos, como hoje |
| `.env` da raiz | root, grupo de `FCINE_USER` | 640 |
| `apps/media/.env` | root, grupo de `MEDIA_USER` | 640 |
| `DATA_DIR` (a pasta e tudo dentro) | `FCINE_USER` e o grupo dele | a pasta em 750; o resto como a API cria (pastas 755, arquivos 644) |
| `DATA_DIR/backups` e `DATA_DIR/transmission` | `FCINE_USER` | 700, como hoje |
| `/var/log/friend-cine.log` e `friend-cine-torrent.log` | `FCINE_USER` | 600 |
| `/var/log/friend-cine-media.log` | `MEDIA_USER` | 600 |

O serviço não consegue alterar o próprio programa nem o próprio `.env`: só escreve em dados e log.
A pasta de dados em 750 fecha a mídia para os outros usuários da máquina; o servidor de vídeo entra pelo grupo.
Ele alcança `media` (e, pelo mesmo grupo, `images`, `originals` e `incoming`), mas não `backups` nem
`transmission`. A API não muda: ela já cria os arquivos com leitura para o grupo.

### Preparo da API e do torrent

`scripts/friend-cine.sh preparar [--dry-run]`, chamado também por `instalar --servico`, por `update` e por
`torrent`. Precisa de root (ou `sudo`/`doas`) só quando há o que mudar. Passos, cada um só se faltar:

1. Cria o grupo e o usuário de sistema, sem senha e sem shell (`addgroup -S`/`adduser -S` no Alpine,
   `useradd --system` nos outros). Se a máquina tem os grupos `video` ou `render`, põe o usuário neles
   (aceleração por placa de vídeo).
2. Confere que esse usuário consegue executar o Node e o FFmpeg e ler a pasta do projeto. Se não consegue
   (projeto dentro de uma `/home` fechada, Node instalado na pasta de outro usuário), para com a explicação,
   sem mexer em nada.
3. Com os serviços parados: passa `DATA_DIR` para o usuário (`chown -R`, só se o dono da pasta não for ele),
   e sempre `DATA_DIR/backups` (a cópia do banco do `update` roda como quem atualiza).
4. Acerta o `.env` e os logs.
5. Regrava os arquivos de serviço (API e, se instalado, torrent) com o usuário e reinicia.

Quem instala sem root no próprio computador não passa por 1 a 4: o serviço continua no usuário dele.

### Preparo do servidor de vídeo

Dentro de `apps/media/scripts/implantar.sh`, no roteiro que roda no servidor, e num
`apps/media/scripts/preparar.sh` para quem instala a peça à mão. Cria `MEDIA_USER`, acerta `.env` e log e
regrava o serviço. Para a mídia ele não conhece a API: lê o grupo dono de `MEDIA_DIR` e põe o usuário nele;
depois prova, como esse usuário, que consegue listar `MEDIA_DIR`. Se não consegue, para e diz o que fazer.
Por isso a ordem é: API primeiro (ela deixa `DATA_DIR` no grupo certo), vídeo depois.

### Produção

Um `update` da API seguido do `implantar.sh` do vídeo faz a troca. São 233 mil arquivos em `DATA_DIR`: a
troca de dono mexe só em metadados. Os serviços reiniciam (as salas caem). Voltar atrás não passa pela
chave (`root` é recusado): é reinstalar os arquivos de serviço da versão anterior e `chown -R root` em
`DATA_DIR` e nos logs; fica escrito em `docs/instalacao.md`.

### Documentação

Seção "Usuário e permissões" em `docs/instalacao.md` (as duas tabelas acima, o preparo, voltar atrás) e em
`apps/media/README.md` (a parte da peça, sem depender da API). As chaves entram nos dois `.env.example`.

## Como se confere

- `scripts/testar-instaladores.sh` ganha os casos do preparo em `--dry-run` (root e não root, chave escrita e
  ausente, nome inválido).
- Num contêiner Alpine descartável, se houver Docker na máquina de desenvolvimento; senão, direto na produção,
  com `--dry-run` antes e a conferência depois: `ps` mostra os três processos fora do root, saúde `up`, um
  filme toca, um torrent baixa, uma conversão termina.

## O que fica com quem constrói

- O nome exato dos comandos de criação de usuário por distro.
- Se o OpenRC abre o log antes ou depois de trocar de usuário (o preparo cria o log com o dono certo, o que
  serve nos dois casos).
