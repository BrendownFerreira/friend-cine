# Friend Cine

Assista filmes, séries e animes junto com os amigos, cada um na sua tela, com play, pausa e posição sincronizados e chat na sala. O Friend Cine roda na sua máquina: você instala, coloca os vídeos e manda o endereço para quem vai assistir.

## O que ele faz

- **Catálogo como num streaming**: títulos (filme, série, anime, outro) com pôster, sinopse e prévia ao passar o mouse; séries com temporadas e episódios. Pôster e sinopse vêm do TMDB quando há chave; sem ela, o pôster sai de um quadro do próprio vídeo.
- **Toca sem esperar conversão**: a versão original é só reempacotada para o navegador quando o formato permite (um filme de 2 h fica pronto em segundos). Áudios, legendas, miniaturas da barra e prévia são preparados em seguida.
- **Versões extras sob demanda**: 2160p, 1080p, 720p e 360p não são geradas sozinhas. Você ativa a que quiser ou envia um arquivo próprio para a posição.
- **Cada um escolhe**: áudio, legenda e qualidade são escolhas de cada pessoa. A qualidade "Auto" prefere sempre a mais alta que a conexão aguenta.
- **Sala sincronizada**: todos controlam play e pausa; quem atrasa é corrigido devagar (velocidade levemente maior ou menor) e, se travar, a sala espera.
- **Placa de vídeo quando houver**: NVIDIA (NVENC), Intel (QSV), AMD (AMF), macOS (VideoToolbox) e Linux (VAAPI), com a CPU como reserva.
- **Atividade**: toda mudança no catálogo fica registrada com o apelido de quem fez.
- **Aparelhos**: PC, Android, iPhone e iPad, Smart TV pelo navegador (layout de TV com setas do controle) e Chromecast.

Não há login: cada pessoa só informa um apelido.

## Instalar e iniciar

Precisa de Node.js 24 ou mais novo e de FFmpeg. Os instaladores perguntam antes de instalar o que faltar.

**Windows**: dê dois cliques em `instalar.bat` e depois em `iniciar.bat`.

**Linux e macOS**:

```bash
./instalar.sh
./iniciar.sh
```

O terminal mostra os endereços, por exemplo `http://localhost:4000` e `http://192.168.0.10:4000`. Quem está na mesma rede abre o segundo. Para amigos fora da sua rede, publique a porta do jeito que preferir (proxy reverso, VPN, túnel); o Friend Cine só escuta numa porta e não mexe em firewall nem roteador.

## Colocar vídeos

- **Pela tela Entrada**: arraste os arquivos (vários de uma vez; envio retomável).
- **Pela pasta**: copie para `data/importar/` (ou a pasta `importar` dentro do `DATA_DIR`). O servidor confere a pasta a cada 10 segundos.

Os arquivos aparecem em **Entrada** com nome, ano, temporada e episódio sugeridos pelo nome do arquivo. Confirme ou corrija, e o título entra no catálogo.

## Configuração

O instalador cria o `.env` a partir do `.env.example`:

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `4000` | porta do site |
| `DATA_DIR` | `./data` | banco (no modo SQLite), vídeos e mídia gerada |
| `DB_DRIVER` | `sqlite` | `sqlite` (um arquivo) ou `mysql` (MariaDB/MySQL) |
| `DB_FILE` | `DATA_DIR/fcine.db` | arquivo do SQLite |
| `DB_HOST` | vazio | servidor do MariaDB/MySQL (obrigatório com `DB_DRIVER=mysql`) |
| `DB_PORT` | `3306` | porta do servidor |
| `DB_USER` | vazio | usuário (obrigatório com `mysql`) |
| `DB_PASSWORD` | vazio | senha do usuário; nunca aparece em log nem em erro |
| `DB_NAME` | vazio | banco da API (obrigatório com `mysql`) |
| `DB_SHADOW_NAME` | vazio | só para criar migrações novas com `npm run db:migracao` (banco de rascunho, que o Prisma esvazia) |
| `DB_TEST_NAME` | vazio | só para `npm run test:mysql` (banco de teste, esvaziado a cada teste) |
| `TMDB_API_TOKEN` | vazio | token de leitura do TMDB (v4) para pôsteres e sinopses (opcional; vale sobre a chave) |
| `TMDB_API_KEY` | vazio | chave da API do TMDB (v3), alternativa ao token |
| `HW_ENCODER` | `auto` | `auto`, `nvenc`, `qsv`, `amf`, `videotoolbox`, `vaapi` ou `cpu` |
| `LOG_LEVEL` | `info` | detalhe dos logs |

### Banco de dados

Por padrão o Friend Cine usa um SQLite em `DATA_DIR/fcine.db`, sem nada para instalar. Para usar um MariaDB, crie os bancos e o
usuário e preencha o `.env` (`DB_DRIVER=mysql` e as chaves `DB_*`):

```sql
CREATE DATABASE IF NOT EXISTS fcine CHARACTER SET utf8mb4;
CREATE USER 'fcine'@'%' IDENTIFIED BY 'troque-esta-senha';
GRANT ALL ON fcine.* TO 'fcine'@'%';
-- só para quem desenvolve: rascunho do "npm run db:migracao" e banco do "npm run test:mysql"
CREATE DATABASE IF NOT EXISTS fcine_shadow CHARACTER SET utf8mb4;
CREATE DATABASE IF NOT EXISTS fcine_test CHARACTER SET utf8mb4;
GRANT ALL ON fcine_shadow.* TO 'fcine'@'%';
GRANT ALL ON fcine_test.* TO 'fcine'@'%';
```

As migrações rodam sozinhas na inicialização (leva alguns segundos; a API avisa "Preparando o banco de dados"). Se elas falharem com o
erro 1419 (CREATE TRIGGER com o log binário ligado e o usuário sem SUPER), ligue `log_bin_trust_function_creators=1` no servidor
ou dê ao usuário o privilégio SUPER.

- **Uma API por banco**: duas instâncias do Friend Cine apontadas para o mesmo banco não são suportadas.
- **Versões**: as migrações foram testadas no MariaDB 12.2 e usam a collation `utf8mb4_nopad_bin`, que só existe no MariaDB;
  no MySQL 8 ela precisaria virar `utf8mb4_0900_bin`.
- **Trazer os dados do SQLite antigo** (`friend-cine.db`): com o SQLite padrão a cópia acontece sozinha na primeira partida, uma
  vez só (depois fica a marca `DATA_DIR/.copiado-de-friend-cine`). Para levá-los a um MariaDB, pare o Friend Cine, configure o `.env`
  e rode `npm run db:copiar` (aceita o caminho de outro arquivo; não olha a marca). A cópia recusa um destino que já tem dados (a
  entrada que o scanner preencheu não conta: ela é trocada pela do antigo), recusa sem gravar nada um nome de título com mais de
  255 caracteres ou um gênero com mais de 100, e não altera o arquivo antigo.
- **Testes no MariaDB**: com `DB_TEST_NAME` preenchido, `npm run test:mysql` roda a suíte da API nesse banco (os testes o esvaziam).

## Desenvolvimento

```bash
npm install
npm run dev      # API (tsx watch) + web (Vite), com proxy da web para a API
npm run check    # tipos, svelte-check, lint e testes
npm run build    # compila shared, web e API
npm start        # produção: uma porta só, API e site juntos
```

Para mexer nas telas sem a API, use o modo simulado:

```bash
npm -w @friend-cine/web run mock:media   # uma vez; gera a mídia de teste (precisa de ffmpeg)
npm -w @friend-cine/web run dev:mock
```

### Estrutura

| Pasta | O que é |
|---|---|
| `apps/api` | Fastify 5, Prisma (MariaDB/MySQL ou SQLite), fila de conversão com FFmpeg, Socket.io, envio tus |
| `apps/web` | SvelteKit (SPA), player HLS (hls.js), sincronia da sala |
| `packages/shared` | contratos Zod de rotas e eventos, regras (nomes de arquivo, posições, sincronia) |
| `scripts` | instaladores e iniciadores por sistema |

A documentação de API fica em `/api/docs` com o servidor rodando.

### Documentos

- [Desenho do sistema](docs/design/2026-12-05-friend-cine-3-design.md)
- [Sistema visual](docs/design/2026-12-05-web-sistema-visual.md)
- [Catálogo (API)](docs/features/api-catalogo.md)
- [Mídia e fila](docs/midia.md)
- [Telas e player](docs/features/web-telas.md)
- [Como contribuir](CONTRIBUTING.md)

## Licença

[MIT](LICENSE)
