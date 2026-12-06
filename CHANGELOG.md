# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Adicionado

- Interface web nova (`apps/web`, SvelteKit): catálogo com destaque, filtros e prévia nos cartões; página do título com temporadas e episódios; "Assistir junto"; salas e sala com player sincronizado e chat; editor do título (TMDB, versões, áudios, legendas, envio próprio); entrada com envio de vários arquivos e classificação em lote; fila ao vivo por recurso; linha do tempo de atividade.
- Player com HLS, qualidade adaptativa, miniaturas na barra, menus de áudio, legenda e qualidade, e Cast.
- Sistema visual de plataforma de streaming, com layout de TV (`?tv=1`) e navegação por setas.
- Modo simulado (`dev:mock`, `mock:media`) para desenvolver sem a API, e roteiro de fumaça (`apps/web/scripts/fumaca.py`).
- Documentação: [sistema visual](docs/design/2026-12-05-web-sistema-visual.md) e [telas](docs/features/web-telas.md).
