# Marca do Friend Cine

O símbolo reúne dois plays sobrepostos. O menor, cinza e deslocado para cima e para a esquerda, representa o amigo que assiste junto. O maior, âmbar e à frente, representa quem está assistindo. A geometria e os cantos do ícone seguem `TRAS`, `FRENTE` e `RAIO` em `apps/web/vite.icones.ts`.

## Uso

- Reserve, em cada lado da marca, uma margem externa igual à altura do play da frente. No desenho-base de 100 unidades, essa altura mede 52 unidades.
- Use o símbolo a partir de 16 px e o logo horizontal a partir de 96 px de largura.
- Use a versão empilhada em espaços verticais, o símbolo sem fundo sobre superfícies escuras e as versões monocromáticas quando a reprodução aceitar uma só cor. Um recorte transparente separa os dois plays e deixa aparecer o fundo da aplicação.
- Preserve proporções e cores dos plays. Mantenha a marca fora dos cartazes e use contornos de texto compostos depois da arte de fundo.
- A tipografia é Onest Variable. A assinatura vetorial usa a instância de peso 750, convertida em contornos.
- A arte do acervo usa as imagens fornecidas pelo catálogo. As reservas da marca entram quando a imagem do título ou da pessoa está ausente ou falha no carregamento.

## Cores

| Uso | Cor |
| --- | --- |
| Fundo | `#0a0e17` |
| Superfície | `#131927` |
| Superfície elevada | `#1c2336` |
| Linha | `#2a3349` |
| Texto e marca monocromática clara | `#f3f1ec` |
| Texto apagado e play de trás | `#a4abbd` |
| Acento e play da frente | `#f5b841` |
| Texto sobre acento e marca monocromática escura | `#14100a` |

## Arquivos e integração

Os caminhos da tabela começam em `apps/web/`, com exceção do guia e dos caminhos marcados pela raiz do monorepo. Os pesos estão em bytes.

| Arquivo | Integração | Dimensões e peso |
| --- | --- | --- |
| `static/marca/simbolo.svg` | Referência da marca com fundo arredondado | Vetor |
| `static/marca/simbolo-transparente.svg` | Símbolo sem fundo, usado no topo abaixo de 400 px | Vetor |
| `static/marca/logo-horizontal.svg` | Topo e administração | Vetor |
| `static/marca/logo-empilhado.svg` | Telas de entrada | Vetor |
| `static/marca/logo-mono-claro.svg` | Reprodução monocromática clara e marca d’água | Vetor |
| `static/marca/logo-mono-escuro.svg` | Reprodução monocromática escura e impressão | Vetor |
| `src/lib/brand/Logo.svelte` | SVG inline no layout principal, em `AuthShell` e no `AdminFrame` | Variantes horizontal, empilhada e símbolo |
| `static/icones/favicon.ico` | Navegadores com suporte a ICO | PNGs de 16, 32 e 48 px · 1.261 |
| `static/icones/favicon.svg` | Favicon vetorial e manifesto | Vetor |
| `static/icones/icone-192.png` | Navegador e manifesto | 192 × 192 · 1.829 |
| `static/icones/icone-512.png` | Manifesto | 512 × 512 · 5.284 |
| `static/icones/icone-maskable-512.png` | Manifesto, com símbolo dentro do círculo central de diâmetro igual a 80% do lado | 512 × 512 · 3.490 |
| `static/icones/apple-touch-icon.png` | Atalho no iOS | 180 × 180 · 1.214 |
| `static/marca/fundo-entrada-largo.avif` | Fundo de entrada em paisagem | 2560 × 1440 · 10.508 |
| `static/marca/fundo-entrada-largo.webp` | Alternativa WebP em paisagem | 2560 × 1440 · 44.966 |
| `static/marca/fundo-entrada-alto.avif` | Fundo de entrada em retrato | 1080 × 1920 · 7.540 |
| `static/marca/fundo-entrada-alto.webp` | Alternativa WebP em retrato | 1080 × 1920 · 28.756 |
| `static/marca/og-padrao.png` | Prévia padrão do site | 1200 × 630 · 118.274 |
| `static/marca/og-convite.png` | Prévia de `/convite` | 1200 × 630 · 119.949 |
| `static/marca/og-sala.png` | Prévia de `/sala/<id>` | 1200 × 630 · 119.356 |
| `static/marca/fonte/og-padrao.svg`, `og-convite.svg` e `og-sala.svg` | Fontes das três prévias, com a arte incorporada | 1200 × 630 cada |
| `src/lib/brand/ilustracoes/TelaVazia.svelte` | Títulos, vídeos e coleções vazias | Vetor |
| `src/lib/brand/ilustracoes/Busca.svelte` | Filtros, busca de etiquetas e painel sem áreas disponíveis | Vetor |
| `src/lib/brand/ilustracoes/SalaVazia.svelte` | Lista de salas e sala indisponível | Vetor |
| `src/lib/brand/ilustracoes/Processando.svelte` | Vídeo sem versão pronta e fila vazia | Vetor |
| `src/lib/brand/ilustracoes/NaoEncontrado.svelte` | 404 e registros não encontrados | Vetor |
| `src/lib/brand/ilustracoes/SemAcesso.svelte` | Área administrativa sem permissão | Vetor |
| `src/lib/brand/ilustracoes/EmConstrucao.svelte` | Área administrativa em construção | Vetor |
| `src/lib/brand/ilustracoes/ListaVazia.svelte` | Cargos, convites, contas, sessões, gêneros, categorias, etiquetas, atividade e episódios | Vetor |
| `src/lib/brand/reservas/Cartaz.svelte` | Cartões do catálogo e página de título | 2:3 |
| `src/lib/brand/reservas/Fundo.svelte` | Destaque do catálogo e cabeçalho de título | 16:9 |
| `src/lib/brand/reservas/Episodio.svelte` | Miniatura de episódio | 16:9 |
| `src/lib/brand/reservas/Pessoa.svelte` | Foto de pessoa em `PersonPhoto` | 1:1 |
| `static/marca/capturas/inicio.webp` | Captura larga no manifesto | 1280 × 720 · 55.090 |
| `static/marca/capturas/sala.webp` | Captura estreita no manifesto | 750 × 1334 · 43.306 |
| `static/marca/email-cabecalho.png` | Cabeçalho para futuro e-mail HTML | 600 × 120 · 4.923 |
| `static/marca/email-cabecalho@2x.png` | Cabeçalho para telas de alta densidade | 1200 × 240 · 10.072 |
| `static/marca/fonte/email-cabecalho.svg` e `email-cabecalho@2x.svg` | Fontes das duas versões de e-mail | Vetor |
| `src/app.html` | Ícones, descrição, indexação e molde das metas sociais | HTML |
| `apps/api/src/app.ts` | Prévia social escolhida ao servir o SPA, com URLs absolutas a partir de `PUBLIC_URL` | HTML entregue pela API |
| `vite.icones.test.ts` | Verificação da estrutura do ICO e dos demais ícones | Teste |
| `apps/api/test/app.test.ts` e `apps/api/test/fixture-web/index.html` | Verificação das prévias por rota e da ausência de imagem sem origem pública | Teste de integração |
| `static/manifest.webmanifest` | Ícones e capturas de instalação | Manifesto |
| `docs/marca.md` | Guia de uso e reprodução das peças | Markdown |

## Como refazer as peças

1. Para mudar o símbolo, atualize as coordenadas em `vite.icones.ts`, nos SVGs de marca, em `Logo.svelte` e nas reservas. O Vite regrava `static/icones/` ao iniciar o ambiente de desenvolvimento ou o build.
2. Para alterar uma prévia, edite o SVG correspondente em `static/marca/fonte/`. A imagem de 1200 × 630 está incorporada no elemento `image`. Aplique a sobreposição escura, componha a assinatura e a frase com contornos de Onest e mantenha os elementos essenciais entre x=365 e x=835 e y=80 e y=550.
3. Abra o SVG em um navegador dentro de uma página sem margens, ajuste o SVG ao tamanho da janela e capture o viewport em PNG com escala de 1×. Exporte as prévias a 1200 × 630. Compacte as cores se necessário para ficar abaixo de 300 KB. Confira o recorte central de 630 × 630, que começa em x=285.
4. Para o cabeçalho de e-mail, rasterize os SVGs correspondentes da mesma forma nos tamanhos de 600 × 120 e 1200 × 240, preservando o fundo sólido.
5. Para atualizar os fundos, exporte AVIF e WebP em 2560 × 1440 e 1080 × 1920. Mantenha cada AVIF abaixo de 180 KB e confira a leitura do cartão e do rodapé sobre o gradiente de `AuthShell`.
6. Para atualizar as capturas, inicie `npm -w @friend-cine/web run dev:mock`. Abra `/?captura-pwa` e `/sala/sala-sexta?captura-pwa` em um navegador limpo para exibir os dados fictícios sem os rótulos do mock. Capture o Início em 1280 × 720 e a sala de sexta com viewport de 375 × 667 e escala de 2×, resultando em 750 × 1334. Exporte em WebP com menos de 150 KB por imagem e mantenha no manifesto os tamanhos, rótulos e caminhos das capturas.
