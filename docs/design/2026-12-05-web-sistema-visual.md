# Interface web: sistema visual

Estado: construído em `apps/web/src/lib/ui` (tokens em `tokens.css`, base em `base.css`). Este documento descreve o que existe, não o que se pretendia. Telas e requisitos: [web-telas.md](../features/web-telas.md).

## Direção

Padrão das plataformas de streaming, executado com acabamento e sem copiar marca. A régua, decidida pelo dono em 2026-12-05: Netflix, Apple TV, Max e Disney+, Plex e Jellyfin. Na prática:

- Tema escuro, cartazes grandes como protagonistas, destaque com fundo do título e degradê, trilhos horizontais.
- Um único acento quente (âmbar) para a ação principal e para o foco.
- Mesma interface em celular, desktop e TV; a TV usa controle remoto (setas, Enter, Voltar).

## Cor

Tokens em `:root`. Contraste calculado pela fórmula WCAG 2.x (texto normal exige 4,5:1 e AA para componentes 3:1).

| Token | Valor | Uso | Contraste sobre `--bg` / `--surface` / `--raised` |
|---|---|---|---|
| `--bg` | `#0a0e17` | fundo da página | (base) |
| `--surface` | `#131927` | cartões, diálogos, painéis | |
| `--raised` | `#1c2336` | campos, itens elevados, hover | |
| `--line` | `#2a3349` | bordas e divisórias (decorativas, nunca a única pista) | 1,5 / 1,4 / 1,2 |
| `--text` | `#f3f1ec` | texto principal | 17,1 / 15,6 / 13,9 |
| `--muted` | `#a4abbd` | texto secundário, metadados, placeholder | 8,4 / 7,6 / 6,8 |
| `--accent` | `#f5b841` | ação principal, foco, seleção | 10,9 / 9,9 / 8,8 |
| `--on-accent` | `#14100a` | texto sobre o acento | 10,7 sobre `--accent` |
| `--ok` | `#4cc38a` | sucesso, pronto | 8,7 / 7,9 / 7,1 |
| `--warn` | `#f5b841` | atenção (mesmo tom do acento) | 10,9 / 9,9 / 8,8 |
| `--bad` | `#f0616d` | erro, ação destrutiva | 6,1 / 5,5 / 4,9 |
| `--info` | `#5ab8f0` | informação | 8,8 / 8,0 / 7,1 |

Estado nunca vai só por cor: sempre há texto ou ícone junto (ex.: "Pronto", "Em preparo", "Sem versão").

## Tipografia

Fonte única: Onest Variable (`@fontsource-variable/onest`), com `system-ui` de reserva. Escala (rem, 1rem = 16px na base):

| Token | Tamanho | Uso típico |
|---|---|---|
| `--text-sm` | 13px | meta, legendas, rótulos de campo |
| `--text-md` | 16px | corpo |
| `--text-lg` | 20px | subtítulos |
| `--text-xl` | 25px | `h2` |
| `--text-2xl` a `--text-5xl` | 31 a 61px | destaques e títulos grandes |

`h1` pesa 800 com espaçamento de letra de -0,03em; `h2` e `h3` pesam 700. Títulos usam `text-wrap: balance`, parágrafos `text-wrap: pretty`. Tabelas e números de progresso usam `tabular-nums`.

## Forma, espaço e foco

- Raio: `--radius-xs` 4px (selos, itens de lista), `--radius-sm` 6px (controles; `--radius` é apelido dele), `--radius-md` 10px (menus e cartões), `--radius-lg` 12px (diálogos), `--radius-pill` (cápsulas e círculos).
- Corpo pequeno: `--text-xs` 12px e `--text-ui` 15px (controles do cabeçalho), além da escala acima.
- Sombras de camada flutuante: `--shadow-pop` (lista presa a um campo), `--shadow-float` (menus), `--shadow-modal` (diálogos).
- Camadas: `--z-raised` 5 (acima do irmão), `--z-header` 20, `--z-menu` 30 (abre sobre a barra), `--z-modal` 50 (também o link "Ir para o conteúdo").
- Margens seguras: `--safe-top/right/bottom/left` (`env(safe-area-inset-*)`, 0 onde não há). `viewport-fit=cover` no `app.html`. `--gutter-start`/`--gutter-end` valem `max(--gutter, margem segura)` e são usados pelo cabeçalho e por `.page-x`; `--header-h` já inclui a margem do entalhe. Quem fixa algo na borda de baixo soma `--safe-bottom`.
- `.visually-hidden` fica ancorada em `top: 0; left: 0`: sem isso, dentro de fileira com `overflow-x: auto` ela escapa do recorte e alarga o documento.
- Alvo de toque mínimo `--tap: 44px` (56px na TV).
- Margem lateral `--gutter`: 16px (celular), 32px a partir de 720px, 5vw na TV. Cabeçalho fixo de `--header-h` 64px (80px na TV, mais a margem do entalhe); páginas sem destaque usam a classe `.page-top`.
- Foco visível em tudo: `:focus-visible` com contorno de 3px no acento e deslocamento de 2px. `--focus-ring` (anel duplo, fundo e acento) é usado onde o contorno seria cortado.
- Barras de rolagem finas, na cor da borda.

## Cabeçalho nas telas de player

Em `/sala/*` e `/assistir/*` o layout põe `data-rota-player` no `<html>`. Abaixo de 720px o cabeçalho deixa de ser fixo (`position: absolute`, rola com a página) para não ficar sobre o vídeo; a tela do player pode usar o atributo para grudar o vídeo no topo. Do 720px para cima nada muda.

## Erros de rota

`routes/+error.svelte` cobre rota inexistente e falha de carga: 404 mostra "Página não encontrada" (`EmptyState`) com saídas para o início e o catálogo; outros códigos mostram `ErrorState` com "Tentar de novo". `ErrorState` traz título e orientação (`hint`) como texto principal; a mensagem do servidor fica como detalhe pequeno.

## Movimento

Curva única `--ease: cubic-bezier(0.22, 1, 0.36, 1)`. Movimento serve a orientação (entrada de painéis, foco, prévia de cartão), nunca decoração. Com `prefers-reduced-motion: reduce`, `base.css` reduz toda animação e transição a 0,01ms e desliga a rolagem suave; a prévia em vídeo dos cartões também não arma.

## TV (10 pés)

Dois gatilhos, mesmo efeito: o atributo `data-tv` no `<html>` e a media query `(min-width: 1600px) and (hover: none)`.

- `?tv=1` na URL liga `data-tv` e vale pela sessão (`sessionStorage`, chave `friend-cine:tv`); o layout aplica o atributo.
- Efeito: fonte-base 112,5%, `--tap` 56px, `--gutter` 5vw (margem de segurança), `--header-h` 80px.
- Na sala, o painel lateral recolhe e abre por botão; o player passa a modo de controle remoto (`hover: none` ou `data-tv`).

## Navegação por setas

`spatialNav` (`lib/ui/spatial-nav.ts`) é aplicado na raiz do layout. Move o foco pela geometria dos focáveis: o vizinho é quem está na direção, na mesma faixa (coluna ou linha) quando possível, pelo menor deslocamento.

| Convenção | Efeito |
|---|---|
| `input`, `textarea`, `select`, `contenteditable` | ficam com as setas (digitar não perde o foco) |
| `[data-nav-trap]` | o elemento (o player) fica com as setas; nas bordas ele dispara `nav:leave` com a direção em `detail`, e a navegação continua a partir dele |
| `[data-nav-layer]` | camada aberta (menus, diálogos). Escape, `BrowserBack` e `GoBack` disparam `nav:close` na camada mais próxima do foco, e quem a abriu a fecha |
| Enter | em elementos com `role="button"`, `link`, `menuitem` ou `tabindex`, equivale a clique |

`<dialog>` fechado não conta como camada. Regra para componentes novos: se abre sobre a tela, leva `data-nav-layer` e escuta `nav:close`.

## Componentes

| Componente | Onde | Notas |
|---|---|---|
| `Button` | `ui/Button.svelte` | variantes `primary`, `secondary`, `ghost`; `icon`; `loading` (spinner e `aria-busy`); com `href` vira link |
| `Icon` | `ui/Icon.svelte` | caminhos desenhados à mão, traço 1,75 em grade 24; decorativo (`aria-hidden`), então botão de ícone leva `aria-label`. Inclui `upload` (envio) |
| `Spinner`, `Skeleton` | `ui/` | carregando |
| `EmptyState` | `ui/EmptyState.svelte` | título, texto e ação opcional; vazio e "nada encontrado" |
| `ErrorState` | `ui/ErrorState.svelte` | mensagem em português e "Tentar de novo" |
| `NicknameGate` | `ui/NicknameGate.svelte` | diálogo modal do apelido, pedido uma vez |
| `Select` | `catalogo/Select.svelte` | lista própria no lugar do `<select>` nativo, que prende as setas |
| `RatingBadge` | `ui/RatingBadge.svelte` | classificação indicativa: quadrado com a faixa nas cores do padrão brasileiro (`RATING_COLORS` em `ui/badges.ts`; L `#1b7f3b`, 10 `#0b6bb8` e 16 `#c8102e` com texto branco, 12 `#f5c400` e 14 `#f07f13` com texto `#111111`, 18 `#0a0a0a` com anel claro), todos acima de 4,5:1 (teste em `badges.test.ts`); `md` 26px, `sm` 22px; `decorative` quando o nome em volta já diz a faixa |
| `TextBadge` | `ui/TextBadge.svelte` | texto curto (qualidade, áudio): `outline` com o traço do badge de formato, `overlay` com fundo escuro translúcido sobre pôster |
| `PersonPhoto` | `ui/PersonPhoto.svelte` | foto redonda de pessoa (elenco, catálogo por pessoa) em tamanho fixo e `loading="lazy"`; sem foto ou quebrada, as iniciais (`initials` em `ui/format.ts`) em `--muted` sobre `--raised`; decorativa, o nome fica ao lado |
| `Confirm` | `editor/Confirm.svelte` | diálogo de confirmação; foco começa em "Cancelar"; `danger` para destrutivo |
| `Player` | `player/Player.svelte` | controles próprios, `data-nav-trap`, menus de áudio, legenda e qualidade |

## Estados

Toda tela que busca dado tem os quatro estados, sempre com texto:

| Estado | Padrão |
|---|---|
| Carregando | `Skeleton` com a forma do conteúdo (cartões, linhas); `Spinner` em ação pontual. Nunca tela em branco |
| Vazio | `EmptyState` com o que fazer a seguir ("Escolha um título e toque em Assistir junto") |
| Erro | `ErrorState` com a mensagem de `ApiClientError` e botão para tentar de novo; erro de ação aparece junto ao controle (`role="alert"`) |
| Sucesso | confirmação curta no próprio lugar (ex.: "Enviado" com ícone), sem balão que some sozinho |

## Texto

- Português do Brasil, com acentos. Frases curtas, voz ativa, verbo no botão ("Criar sala", "Assistir junto").
- Sem rótulos em caixa-alta; hierarquia vem de peso e tamanho.
- Sem separador "·" para unir metadados (ano, duração, tipo): espaçamento e agrupamento fazem o trabalho, ou vírgula.
- Sem "→" em botão ou link; a ação está no verbo.
- Erros dizem o que houve e o que fazer, sem código técnico.
- Dados do modo simulado levam "(SIMULADO)" no nome, para nunca passarem por reais.
