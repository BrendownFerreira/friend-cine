# Badges de classificação, resolução e áudio, e mais dados do TMDB

Estado: aprovado pelo dono em 2026-12-08. Respostas do dono em 2026-12-08, ao pé da letra, na seção
"Decisões do dono".

## Por quê

A página do título e os cards mostram pouco do que já sabemos: a classificação indicativa nem é lida, e a
resolução e o áudio só aparecem no editor. O TMDB entrega muito mais do que guardamos (hoje: nome, nome
original, ano, sinopse, pôster, fundo, duração, gêneros, coleção e palavras-chave).

## Decisões do dono (2026-12-08)

- Dados a guardar além da classificação: "Nota, frase e situação", "Elenco e direção", "Trailer e logo",
  "País e estúdio" (os quatro grupos).
- Sem classificação do Brasil no TMDB: "Converter a dos EUA".
- Badges sobre a imagem dos cards: "Classificação" e "Resolução" (áudio não).
- Pedido original: na página do título, ao lado do badge de formato, a classificação com as cores de
  costume e possivelmente resolução e áudio; nos cards, os badges sobre a imagem, estilo streaming, sem
  tomar espaço, sumindo quando o mouse passa e a prévia começa.

## Objetivos

- Classificação indicativa em todo título que o TMDB conhece, com as cores do padrão brasileiro.
- Badges na página do título (classificação, resolução, áudio) e nos cards (classificação, resolução).
- Guardar os quatro grupos de dados e mostrá-los na ficha do título.
- Títulos já cadastrados ganham os dados sem recadastrar.

## Fora

- Filtro ou bloqueio por classificação (depende de login e perfis, que estão no backlog).
- Página própria de ator com tudo em que ele aparece no TMDB: só o que está no nosso catálogo.
- Tocar o trailer dentro da sala.

## O que faria isto fracassar

- Mostrar como oficial uma classificação que foi convertida.
- Uma sincronização apagar a classificação que o dono escolheu à mão.
- Badge cobrindo o rosto do pôster ou continuando visível sobre a prévia em movimento.
- A leitura do TMDB ficar mais lenta ou estourar o limite de pedidos na atualização dos títulos antigos.

## Caminhos considerados

1. **Colunas e tabelas próprias para o que as telas usam (escolhido).** Classificação, nota, frase,
   situação, estreia, trailer e logo viram colunas do título; pessoas e empresas viram tabelas com ligação.
   O banco responde filtro e ficha sem reabrir JSON, e o contrato fica tipado.
2. **Guardar a resposta inteira do TMDB num campo JSON e derivar na leitura.** Rápido de escrever, mas o
   catálogo passa a depender do formato do TMDB e nada disso é pesquisável.
3. **Não guardar: buscar no TMDB quando a página abre.** Sem migração, mas cada visita depende do TMDB e os
   cards não teriam classificação sem um pedido por título.

## Dados

Tudo vem do mesmo pedido de detalhes, acrescentando ao `append_to_response` de hoje: `release_dates`
(filme) ou `content_ratings` (série), `credits` (filme) ou `aggregate_credits` (série), `videos` e
`images`. Nenhum pedido a mais por título.

### Classificação indicativa

- Colunas no título: a faixa (`L`, `10`, `12`, `14`, `16`, `18`) e a origem (`br`, `us`, `manual`).
- Brasil primeiro: filme pelo `release_dates` do país `BR` (a primeira certificação não vazia, preferindo
  o lançamento em cinema); série pelo `content_ratings` de `BR`. Valor fora da lista é ignorado.
- Sem Brasil, converte a dos EUA e grava a origem `us`:

| EUA (filme) | EUA (série) | Faixa |
|---|---|---|
| G | TV-Y, TV-G | L |
| PG | TV-Y7, TV-PG | 10 |
| PG-13 | | 12 |
| | TV-14 | 14 |
| R | | 16 |
| NC-17 | TV-MA | 18 |

- Sem Brasil e sem EUA: vazio, sem badge.
- O editor do título ganha a escolha da faixa. O que o dono escolhe grava a origem `manual`, e nenhuma
  sincronização a troca. Limpar a escolha devolve o título à regra automática.
- O badge convertido é igual ao oficial na cor, com a dica "aproximada, pela classificação dos EUA" ao
  passar o mouse e no texto para leitor de tela. A ficha do título diz a origem por extenso.

### Nota, frase e situação

Nota do público e quantidade de votos, frase de efeito, data de estreia completa e situação (em exibição,
encerrada, cancelada, lançado e afins, traduzida na tela).

### País e estúdio

Países de origem (códigos) no título. Empresas numa tabela própria (id do TMDB, nome, logo, tipo: estúdio
ou canal) com ligação ao título: produtoras para filme e série, e o canal ou serviço original para série.

### Elenco e direção

- Tabela de pessoas (id do TMDB, nome, foto) e tabela de créditos (título, pessoa, papel: elenco, direção
  ou criação; personagem; ordem).
- Elenco: os 20 primeiros pela ordem do TMDB. Direção no filme; criadores na série.
- A ficha do título mostra direção ou criação e uma faixa do elenco com foto, nome e personagem. Clicar
  numa pessoa abre o catálogo filtrado pelos títulos nossos em que ela aparece.

### Trailer e logo

- Trailer: a chave do vídeo do YouTube, preferindo trailer oficial em português, depois em inglês. A
  página do título ganha o botão "Trailer", que abre o vídeo num diálogo. O player do YouTube só é
  carregado no clique, pelo domínio sem cookies, e a política de segurança do site libera só esse domínio
  em quadro.
- Logo: a imagem do nome do título, preferindo português, depois inglês, depois sem idioma. É baixada e
  guardada como o pôster. O destaque da home e o topo da página do título usam o logo no lugar do nome em
  texto, com o nome como texto alternativo; sem logo, fica o texto de hoje.

### Títulos já cadastrados

- Uma ação "Atualizar dados do TMDB" no título refaz a leitura e grava só o que é do TMDB, preservando o
  que foi editado à mão (classificação manual, nome e sinopse que o dono mudou).
- Uma ação em lote para todos os títulos com vínculo no TMDB, um por vez com intervalo entre pedidos, com
  progresso na tela e podendo ser interrompida. Roda a pedido do dono, não sozinha na subida.

## Badges

### Cores da classificação

| Faixa | Cor |
|---|---|
| L | verde |
| 10 | azul |
| 12 | amarelo |
| 14 | laranja |
| 16 | vermelho |
| 18 | preto |

Quadrado de cantos arredondados com o número ou a letra, contraste conferido em cada cor. A cor nunca é o
único sinal: o texto está sempre no badge.

### Página do título

Ao lado do badge de formato: classificação, resolução e áudio.

- Resolução: a melhor qualidade pronta entre os arquivos do título (`4K`, `1080p`, `720p` e assim por
  diante), pelos nomes que a tela já usa.
- Áudio: `Dublado` quando há faixa em português e o idioma original é outro; `Legendado` quando há legenda
  em português; os dois quando houver os dois; `5.1` quando alguma faixa pronta tem seis canais.
- Na série, os dois valem para o conjunto dos episódios prontos.

### Cards do catálogo

- Sobre a imagem do pôster: classificação num canto de baixo e resolução no canto oposto, pequenos, com
  fundo que garante leitura sobre qualquer pôster.
- Quando a prévia começa a tocar, os badges somem com uma transição curta; voltam quando ela para. Quem
  pediu menos movimento no sistema vê a troca sem animação.
- Vale para todo lugar que usa o card de título: home, catálogo, coleções e sugestões. O card de episódio
  não ganha badges.
- A lista do catálogo passa a trazer a faixa, a origem e a melhor resolução de cada título, para o card
  não fazer pedido próprio.

## Em que ordem construir

1. Classificação, nota, frase, situação e país; badges na página do título e nos cards; ações de
   atualizar. É a parte que o dono pediu primeiro e a que mexe em telas que outras frentes também tocam.
2. Elenco, direção, criação e empresas, com a ficha do título e o filtro por pessoa.
3. Trailer e logo.

## Cuidados com as outras frentes

- A migração é escrita à mão, e o número dela pode colidir com a do torrent: confere-se contra a main na
  hora de juntar.
- A página do título também é tocada pela frente de assistir sozinho; esta frente parte da main depois
  que ela entrar, ou resolve a junção no fim.

## Fica para quem constrói

- Nomes de colunas e tabelas, e o formato exato dos campos no contrato.
- Posição fina dos badges no card em cada largura.
- Intervalo entre pedidos da atualização em lote, medido contra o limite do TMDB.
