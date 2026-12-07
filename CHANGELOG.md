# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Adicionado

- Sala com senha opcional (6 números): a senha é conferida ao entrar, com limite de 5 erros por endereço e 5 minutos de espera; o dono entra sem digitar; a janela "Compartilhar" manda o link com ou sem a senha (no fragmento `#senha=`, que não chega ao servidor); salas com senha aparecem com cadeado.
- Os scripts do Linux e do macOS saíram da raiz e ficam em `scripts/`: o ponto de entrada é `scripts/friend-cine.sh` (`instalar [--servico]`, `executar`, `start`, `stop`, `restart`, `status`, `update`, `remover-servico`), em POSIX `sh` (sem bash). `instalar --servico` registra o serviço pelo sistema da máquina (systemd, OpenRC no Alpine ou launchd no macOS), com modelos em `scripts/unix/servico/`, rodando como o usuário que chamou, na pasta do projeto. `update` faz `git pull --ff-only`, `npm ci`, a montagem e reinicia o serviço.
- Alpine Linux (3.23+): instala `nodejs npm ffmpeg openssl` com `apk add`, usando `doas` quando não há `sudo`. `scripts/testar-instaladores.sh` simula Alpine, o serviço e o `update`, e confere a sintaxe também no ash do busybox.
- Idioma editável em cada faixa de áudio e legenda (com região: `pt-BR`, `es-419`), enviar e apagar legenda `.srt`/`.vtt` no editor do título e "Refazer miniaturas e prévia" por arquivo. Sem legenda marcada como Padrão, o master liga a legenda portuguesa conforme o idioma do áudio, e o player segue o master. Miniaturas, pôster e prévia levam o carimbo de tempo no nome do arquivo. A regra nova do Padrão da legenda (o arquivo não marca mais) vale só para análises novas; o que já está no banco fica como está. Ver [mídia](docs/midia.md).
- Banco pelo Prisma, escolhido por `DB_DRIVER`: SQLite (padrão) ou MariaDB/MySQL (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`), com migrações versionadas aplicadas na inicialização. `npm run db:copiar` leva os dados do `friend-cine.db` antigo (feita sozinha na primeira partida com SQLite) e `npm run test:mysql` roda os testes no MariaDB. `/api/v1/health` mostra `dbDriver`.
- Banco de teste em servidor próprio: `DB_TEST_HOST` e `DB_TEST_USER` (obrigatórios), `DB_TEST_PORT` (padrão 3306) e `DB_TEST_PASSWORD` apontam os testes MySQL, `db:ensaio`, `db:trazer` e `db:migracao` (rascunho `DB_SHADOW_NAME`) para um MariaDB local, sem herdar usuário, senha ou porta das `DB_*`; sem `DB_TEST_HOST`, ou com o host e a porta da produção, os comandos recusam (salvo `DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO=1`, perigoso). O `db:ensaio` lê a produção em sessão READ ONLY e escreve o clone no servidor de teste.
- `iniciar.bat` e `iniciar.sh` reinstalam e remontam o app quando o `package-lock.json` muda (`npm ci` + montagem, uma vez por atualização).
- `npm run db:migracao -- <nome>` escreve a próxima migração do MySQL com `prisma migrate diff`, sem alterar nenhum banco do app (só o rascunho `DB_SHADOW_NAME`).
- Interface web nova (`apps/web`, SvelteKit): catálogo com destaque, filtros e prévia nos cartões; página do título com temporadas e episódios; "Assistir junto"; salas e sala com player sincronizado e chat; editor do título (TMDB, versões, áudios, legendas, envio próprio); entrada com envio de vários arquivos e classificação em lote; fila ao vivo por recurso; linha do tempo de atividade.
- Player com HLS, qualidade adaptativa, miniaturas na barra, menus de áudio, legenda e qualidade, e Cast.
- Sistema visual de plataforma de streaming, com layout de TV (`?tv=1`) e navegação por setas.
- Modo simulado (`dev:mock`, `mock:media`) para desenvolver sem a API, e roteiro de fumaça (`apps/web/scripts/fumaca.py`).
- Documentação: [sistema visual](docs/design/2026-12-05-web-sistema-visual.md) e [telas](docs/features/web-telas.md).

- Catálogo organizado: o título tem formato (`movie`, `series`, `other`; Anime deixou de ser tipo e virou categoria) e se classifica em categorias, gêneros em árvore (o filtro por um gênero traz os filhos), tags com nome em cada idioma e várias palavras-chave do TMDB, e coleções aninhadas com tipo (universo, franquia, saga, tema, estúdio), papel do título e ordem. Rotas novas: `/categories`, `/genres`, `/tags`, `/collections` (com `tmdb-fill`) e `/titles/:id/similar`; `GET /titles` filtra também por `category`, `tag` e `collection`. A tag sem título não é mais apagada sozinha: fica, com os nomes e as palavras-chave, até o dono apagá-la. Os parecidos pontuam categoria (1), gênero (1) e tag (2); só franquia e saga excluem títulos. A contagem de uma coleção soma os títulos dela e de todas as descendentes, sem repetir. A migração `0004` leva os dados de hoje (gêneros do TMDB desdobrados, tags e coleções) e grava a semente de categorias e gêneros. Ver [API do catálogo](docs/features/api-catalogo.md).
- Telas novas: Coleções (`/colecoes`) e Coleção (`/colecao/id`, com visual por tipo, ordem da história ou de lançamento e edição na página), Classificação (`/classificacao`, abas Categorias, Gêneros e Tags), filtros de categoria, gênero e etiqueta no Catálogo, trilhas por categoria e de coleções no Início, trilha de coleções e "Parecidos" no título, e a classificação completa no editor. Nos campos de etiquetas, sair do campo só escolhe a opção que casa exato com o texto; item novo pede Enter ou "Criar …". Ver [telas](docs/features/web-telas.md).

### Removido

- `instalar.sh`, `iniciar.sh`, `instalar.bat` e `iniciar.bat` da raiz do projeto. No Windows os `.bat` continuam em `scripts/windows/`; o serviço do Windows ficou no backlog.
