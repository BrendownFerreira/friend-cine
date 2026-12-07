# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Adicionado

- Idioma editável em cada faixa de áudio e legenda (com região: `pt-BR`, `es-419`), enviar e apagar legenda `.srt`/`.vtt` no editor do título e "Refazer miniaturas e prévia" por arquivo. Sem legenda marcada como Padrão, o master liga a legenda portuguesa conforme o idioma do áudio, e o player segue o master. Miniaturas, pôster e prévia levam o carimbo de tempo no nome do arquivo. A regra nova do Padrão da legenda (o arquivo não marca mais) vale só para análises novas; o que já está no banco fica como está. Ver [mídia](docs/midia.md).
- Banco pelo Prisma, escolhido por `DB_DRIVER`: SQLite (padrão) ou MariaDB/MySQL (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`), com migrações versionadas aplicadas na inicialização. `npm run db:copiar` leva os dados do `friend-cine.db` antigo (feita sozinha na primeira partida com SQLite) e `npm run test:mysql` roda os testes no MariaDB. `/api/v1/health` mostra `dbDriver`.
- `iniciar.bat` e `iniciar.sh` reinstalam e remontam o app quando o `package-lock.json` muda (`npm ci` + montagem, uma vez por atualização).
- `npm run db:migracao -- <nome>` escreve a próxima migração do MySQL com `prisma migrate diff`, sem alterar nenhum banco do app (só o rascunho `DB_SHADOW_NAME`).
- Interface web nova (`apps/web`, SvelteKit): catálogo com destaque, filtros e prévia nos cartões; página do título com temporadas e episódios; "Assistir junto"; salas e sala com player sincronizado e chat; editor do título (TMDB, versões, áudios, legendas, envio próprio); entrada com envio de vários arquivos e classificação em lote; fila ao vivo por recurso; linha do tempo de atividade.
- Player com HLS, qualidade adaptativa, miniaturas na barra, menus de áudio, legenda e qualidade, e Cast.
- Sistema visual de plataforma de streaming, com layout de TV (`?tv=1`) e navegação por setas.
- Modo simulado (`dev:mock`, `mock:media`) para desenvolver sem a API, e roteiro de fumaça (`apps/web/scripts/fumaca.py`).
- Documentação: [sistema visual](docs/design/2026-12-05-web-sistema-visual.md) e [telas](docs/features/web-telas.md).
