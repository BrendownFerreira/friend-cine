# Mídia pelo servidor em Go

Terceira frente da plataforma, depois das contas e do progresso na conta. Estado: aprovado pelo dono em 2026-12-09 (o instalador do Windows fica fora desta frente: decisão de quem planeja, sem resposta do dono)
(revisto com as respostas dele de 2026-12-09).
Continua `docs/design/2026-12-08-servidor-de-midia-design.md` ("Frentes seguintes", itens 1 e 3) e fecha o que
`docs/design/2026-12-09-contas-convite-e-login-obrigatorio-design.md` deixou aberto de propósito.

## Por quê

O site inteiro pede conta, menos o vídeo. Os dois `master.m3u8` e tudo em `/media` ficaram abertos porque o
Chromecast não manda o cookie da sessão: quem adivinhar o número de um vídeo baixa o filme sem conta, e quem foi
desligado continua com o endereço funcionando. Ao mesmo tempo, o núcleo do servidor de mídia em Go está pronto e
medido, mas não serve nada. Esta frente liga as duas pontas: a API assina um link por pessoa, e o Go, instalado como
peça própria, entrega os arquivos conferindo esse link, sem cookie, o que mantém a TV funcionando.

## Decisões do dono (2026-12-09)

Ao pé da letra, respondendo às quatro perguntas do rascunho.

1. Por onde o vídeo chega: "por enquanto o mesmo endereço, passando pela api, mas no futuro, acho prudente não, o
   servidor de midia quando for pensar em segurança a api autenticar ele se comunicar e todo o processo de segurança
   para nao vazamento de midia ou consumo indevido e etc"
2. Onde compila: "pode ser aqui, ou lá, seria prudente o monorepo do servidor de midia ter seus scripts de instalação e
   configuraçao e os da api os dele, e o front os dele, assim teriamos 3 mono repo e as midias do servidor seriam
   movidos para dentro do servidor de midia, realmetne para ser um servidor de midia completo"
3. Se o Go cair, o vídeo continua? "acho que não, porque em casos onde se o servidor de midia estiver separado da api em
   outro link ou maquina pode dar problema, não?"
4. Acesso externo: "hoje esta por tunel, mas a entrada vai ser pelo front-end, quem configura, sobe o front-end, e nele a
   config da api, sobe o repo da api, e do servidor da midia, e a api orquestra o front depende dela e o midia tb"

## Como li as respostas

O que segue é leitura minha, não palavra do dono. Confira.

- A direção são três peças instaláveis em separado (front, API, servidor de mídia), cada uma com os próprios scripts de
  instalação e de configuração, e a API no meio orquestrando. "3 mono repo" li como três peças com scripts e
  configuração próprios dentro deste repositório, não como três repositórios git: dividir o repositório não muda nada
  desta frente e fica para quando o dono decidir.
- O servidor de mídia pode um dia ficar em outra máquina ou outro endereço, e os arquivos de mídia passam a ser dele.
- Nesta frente, então:
  - o servidor de mídia é um **serviço próprio**, com serviço OpenRC, script de instalação e de configuração dele em
    `apps/media`. Não é filho da API. A API o alcança por endereço e segredo configurados, e nada no código da API supõe
    o mesmo disco para **servir** vídeo;
  - **sem reserva**: se o Go não responde, o vídeo para com erro claro na tela. A API deixa de servir vídeo por conta
    própria;
  - continua o mesmo endereço, com a API repassando `/s/*`, mas trocar para o endereço próprio do Go é configuração;
  - o binário é compilado nesta máquina e enviado pelo script do servidor de mídia. Compilar lá fica documentado como
    alternativa, sem instalar nada agora.
- "Hoje está por túnel" responde à pergunta 4; não sei se o túnel tem endereço fixo. Só importa para o dia do endereço
  próprio do Go.

## Como é hoje

Conferido no código de `main` em 7cb81c3.

**A API serve o vídeo, aberto.**

- `/media/*` é o `@fastify/static` sobre `DATA_DIR/media`, marcado público rota a rota
  (`apps/api/src/media/plugin.ts:32-51`), com CORS `*` e cache de um dia, menos `.m3u8` e `.vtt` (`plugin.ts:46-48`).
- Os dois masters são rotas públicas montadas a cada pedido a partir do banco (`plugin.ts:57-61`, `service.ts:442-458`).
- A guarda nem lê o cookie em `/media` (`apps/api/src/auth/guard.ts:108`) e deixa passar o que é público (`guard.ts:116`).
  O teste de mundo fechado lista as três como públicas (`apps/api/test/auth.rotas.test.ts:30-35`).
- Endereços: `mediaUrl` monta `/media/<caminho>` (`apps/api/src/media/hls.ts:42`) e é usado nas linhas do master
  (`hls.ts:111`, `115`, `126`), no pôster de quadro do vídeo, nas miniaturas, na prévia e na legenda
  (`service.ts:423`, `431`, `432`, `931`). O catálogo tem uma cópia própria dele, `playableMediaUrls`
  (`apps/api/src/catalog/mappers.ts:109-111`), usada nas listas e no título (`catalog/titles.ts:144`, `250`, `259`, `392`).
  O endereço do master sai de `masterUrl` (`service.ts:943-946`).
- Tudo de um vídeo mora em `DATA_DIR/media/<playable>/...`: versões, áudios, legendas extraídas, miniaturas,
  pôster, prévia (`service.ts:600`, `662`, `683-687`, `716-717`, `736`) e as legendas enviadas
  (`<playable>/legendas`, `service.ts:53` e `340`). Um prefixo `<playable>/` cobre um vídeo inteiro.

**A API também grava e lê a pasta de mídia.** A pasta é `DATA_DIR/media`, fixa (`service.ts:105`). A conversão com
FFmpeg escreve nela (`service.ts:600-623`, `662-667`, `683-688`, `716-723`, `736-743`), mede as playlists lendo do disco
(`hls.ts:7-8`) e o apagar remove arquivos dela (`catalog/delete.ts:160-161`). Ou seja: hoje a API é dona dos arquivos.

**O que a web pede.** Tudo vem pronto da API; a web não monta endereço de mídia.

- Player: `src` vai para o hls.js (`apps/web/src/lib/player/Player.svelte:242`) ou para o HLS nativo do Safari
  (`Player.svelte:176`); as miniaturas são um `fetch` do `thumbs.vtt` (`Player.svelte:269`), e os sprites são resolvidos
  contra o endereço do vtt (`lib/player/thumbs.ts:16-17`). Quem passa `masterUrl` e `thumbsUrl`: assistir
  (`routes/assistir/[id]/+page.svelte:311`) e sala (`routes/sala/[id]/+page.svelte:416`).
- Prévia ao passar o mouse e pôster: `<video src>` e `<img src>` direto (`lib/catalogo/PosterCard.svelte:36` e `41`,
  `lib/titulo/EpisodeCard.svelte:60`).
- Chromecast: `castTo` manda ao aparelho o master em endereço absoluto, na origem da aba
  (`lib/player/cast.ts:44`, `new URL(masterUrl, location.href)`). Quem está na LAN manda o IP da LAN; quem está pelo
  túnel manda o endereço do túnel. Os pedaços vêm dos caminhos que o master aponta, na mesma origem.
- PiP usa o mesmo `<video>`: não tem endereço próprio. Download por `/media`: nenhum hoje (procurei `download`,
  `vttUrl` e `/media` em `apps/web/src`; `vttUrl` só aparece no simulado).

**O núcleo em Go (`apps/media`).**

- Link `/s/<token>/<caminho>`; token = `base64url(carga).base64url(HMAC-SHA256)`; carga com versão, id da chave,
  validade, prefixo, sessão (opcional) e modo (`apps/media/contrato/token.md:18-44`). Não carrega IP.
  Vetores para o assinador em TypeScript em `contrato/vetores.json` (`token.md:127-156`).
- Confere forma, token (403 com corpo fixo), extensão e confinamento à pasta (`internal/servir/servir.go:102-151`).
  Extensões aceitas: `.m3u8 .vtt .m4s .ts .mp4 .jpg .webp .png` (`servir/caminho.go:56-65`): cobrem `init.mp4`,
  pedaços, sprites, pôster e prévia. CORS `*` em toda resposta (`servir.go:105-106`).
- Lê a chave do ambiente na subida (`cmd/friend-cine-media/main.go:102`); chaves trocadas e revogações vivem só na
  memória (`README.md:113-114`, `internal/assinatura/conferidor.go:43`). Um reinício esquece as revogações.
- Controle: saúde (versão, tempo no ar, disco livre, mídia acessível, ids das chaves; não diz a pasta), métricas, chaves,
  revogar (até 30 dias), aquecer, encerrar (`internal/controle/controle.go:79-84`, `32`, `204`;
  `controle/saude.go:9-13`). Bearer fixo, sem outra autenticação (`controle.go:89-103`).
- Padrões: pública em `0.0.0.0:4100`, controle em `127.0.0.1:4101`, teto de 256 conexões por IP
  (`apps/media/README.md:37-48`). O IP é o do par TCP.
- A comparação com a rota `/media` da API não foi feita (`apps/media/docs/medidas.md:75`).

**Sessões.** Duram 30 dias, renovadas pelo uso (`apps/api/src/auth/sessions.ts:6`, `62-72`). Toda saída passa por
`revokeSession` ou `revokeAccountSessions` (`sessions.ts:75-86`): sair, encerrar aparelho, desligar conta, repor
senha, redefinir (`admin/accounts.ts:125`, `144`, `176`, `admin/sessions.ts:35`, `auth/me.ts:51`, `auth/register.ts:134`,
`auth/routes.ts:90`, `126`). A exceção é `npm run admin:repor`, que roda em outro processo, com o serviço no ar
(`apps/api/scripts/admin-repor.ts:1-2`, `auth/seed.ts:53`).

**Implantação.** Uma peça só: a API serve o build da web (`apps/api/src/app.ts:92`). `scripts/implantar.sh:45` só roda
`friend-cine.sh update` no servidor, que faz pull, cópia do banco, `npm ci`, build e restart
(`scripts/unix/atualizar.sh:26-54`). Nada compila nem instala Go. O serviço OpenRC roda só o `node`
(`scripts/unix/servico/friend-cine.openrc:5-6`) e não reinicia sozinho; só o systemd reinicia (`docs/instalacao.md:48`).

**Exposição fora da LAN.** O Friend Cine escuta uma porta só e quem expõe é o dono, com túnel, proxy ou VPN
(`README.md:73`); hoje, por túnel (resposta 4). O código prevê o túnel da Cloudflare (`TRUST_CF_CONNECTING_IP`,
`.env.example:63-65`, `apps/api/src/config.ts:35-36`) e lê `X-Forwarded-Proto` de par confiável (`guard.ts:37-42`). Não
existe `PUBLIC_URL` nem `ALLOWED_ORIGINS` no código de hoje: todo endereço que a web gera sai de `location.origin`.

### O teste do Go que falha

`TestRevogarComTokenNoCache` (`internal/assinatura/conferidor_test.go:161-178`) falha em "revogação encurtada" com
Go 1.27.4 no Windows. Não é do Windows: é o relógio. O teste usa um "agora" fixo, 2026-12-09 12:00 UTC
(`internal/assinatura/token_test.go:23`), mas `Revogar` poda as revogações vencidas pelo relógio do sistema
(`conferidor.go:85-100`, `time.Now()`). Desde 12:01 UTC de 2026-12-09, a primeira revogação (`agora+60`) já está no
passado para o relógio real; a segunda chamada a poda e grava a mais curta (`agora+10`), e a conferência em `agora+30`
dá `ok`. O teste passava quando foi escrito (2026-12-08) e falha em qualquer máquina daqui em diante.

Conferido numa cópia descartável do pacote: com o "agora" do teste igual ao relógio real, passa; atrasado 120 s,
falha do mesmo jeito; atrasado 30 s, passa. O código de produção está certo (o servidor usa o mesmo relógio para podar
e para conferir). Conserto: o teste usa um "agora" relativo ao relógio real, ou `Revogar` recebe o instante de quem
chama. Os demais testes passam.

## Objetivos

- O servidor de mídia vira peça própria: instalado, configurado e implantado pelos scripts dele, como serviço.
- A API assina, para quem tem sessão, um link por pessoa e por vídeo, e alcança o servidor de mídia só por endereço e
  segredo configurados.
- Os dois `master.m3u8` e `/media/*` deixam de ser abertos: sem link válido, nada sai. A API para de servir arquivo de
  mídia.
- Player, sala, prévias, miniaturas, pôsteres de quadro e legendas tocam pelo link novo.
- Chromecast continua funcionando, na LAN e pelo túnel, como hoje.
- Quem sai, tem o aparelho encerrado ou a conta desligada perde o vídeo na hora; no pior caso, em até 7 horas.
- Servidor de mídia fora do ar: o vídeo para, com uma mensagem que diz isso.
- Trocar para o endereço próprio do Go é configuração, não código.

## Fora desta frente

As frentes seguintes da direção estão em "A direção: três peças". Além delas:

- Troca periódica da chave de assinatura (o Go já aceita duas chaves; a API não usa ainda).
- Aquecimento automático quando a sala começa.
- `/images/*` (arte do TMDB, fora da pasta de mídia), que já pede sessão e continua na API.
- Convidado que só vê a sala (`docs/backlog.md`).

## O que faria desta frente um fracasso

- A TV parar de tocar, na LAN ou pelo túnel.
- O vídeo depender de dois processos e ninguém saber qual caiu: o player mostrando um erro genérico, ou o serviço da
  mídia parado sem aparecer na saúde da API.
- Um filme cair no meio porque o link venceu, ou porque a API ou o Go reiniciaram com chaves diferentes.
- Token ou segredo aparecendo em log, métrica ou resposta de erro. O log de pedidos da API registra o endereço inteiro
  de cada pedido (`apps/api/src/app.ts:55`, logger padrão do Fastify): sem cuidado, o token vai para lá.
- Quem foi desligado continuar assistindo além do prazo dito aqui, inclusive porque o Go reiniciou e esqueceu as
  revogações.
- Atrás do repasse, o teto de conexões por IP do Go barrar todo mundo de uma vez, porque todos chegam de `127.0.0.1`.
- A API voltar a servir vídeo por algum caminho esquecido.
- Ficar mais lento que hoje na LAN.

## Caminhos considerados

**Por onde o navegador chega ao Go.**

1. **Mesma origem, a API repassa (escolhido pelo dono, "por enquanto").** Os links ficam no próprio endereço do site,
   `/s/<token>/<caminho>`, relativos, como `/media` hoje. A API recebe `/s/*` e repassa ao endereço interno do Go. Funciona
   na LAN, pelo túnel e no Chromecast sem configuração de rede, e o `cast.ts` não muda. Custo: os bytes do vídeo passam
   pelo Node (só repassados; quem confere e lê o disco é o Go), num custo ainda não medido.
2. **Origem própria do Go.** O navegador fala direto com o servidor de mídia. É para onde o dono quer ir, depois da
   segurança (ver "O dia do endereço próprio"). Aqui fica pronto como configuração: `MEDIA_PUBLIC_URL` preenchido troca os
   links relativos por absolutos.
3. **Go na frente de tudo.** O Go escuta a porta do site e repassa à API o que não é `/s/`. Descartado: o site inteiro
   dependeria do Go, a API veria todo pedido vindo de `127.0.0.1` (quebra `guard.ts:33-42` e `rooms/address.ts`), e vai
   contra as três peças com a API orquestrando.

**Quem sobe o processo.**

1. **Serviço próprio, com os scripts do servidor de mídia (escolhido, pela resposta 2).** Serviço OpenRC dele, `.env`
   dele, instalação e configuração em `apps/media`. Funciona igual com o Go na mesma máquina ou em outra. Custo: o
   segredo tem de bater entre dois `.env`, e o vídeo passa a depender de dois serviços no ar.
2. **Filho da API (era o recomendado no rascunho).** Sem serviço novo e sem segredo combinado, mas prende o Go à máquina
   da API e vai contra a direção das três peças.

**Se o Go cair.** Sem reserva (resposta 3): a API não serve vídeo nenhum por conta própria. Com reserva, a API
precisaria do mesmo disco, o que não vale com o Go em outra máquina.

## Como funciona

### O link

- Formato e regras do contrato v1, sem mudança no Go: `p` = `<playable>/` (o vídeo inteiro), `s` = id da sessão (o
  número da linha, nunca o token do cookie), `m` = `r`.
- Validade: no mínimo 6 horas, arredondada para cima até a hora cheia (6 a 7 horas). O mesmo link vale a hora inteira,
  o que deixa o cache do navegador trabalhar; cobre o filme mais longo com folga de pausa. O token não prende IP: o
  Chromecast pede de outro endereço que o navegador.
- A API assina onde hoje escreve `/media`: um ponto só, no lugar de `mediaUrl` e de `playableMediaUrls`, recebendo a
  sessão do pedido. Quem chama: `getPlayable`, o master, as listas e o título do catálogo.
- Com `MEDIA_PUBLIC_URL` vazio, o link é relativo (`/s/<token>/...`); preenchido, é absoluto
  (`<MEDIA_PUBLIC_URL>/s/<token>/...`). Os sprites e os pedaços seguem relativos ao arquivo que os aponta, então herdam
  a origem certa nos dois casos.
- O master continua na API (é montado do banco a cada pedido), mas passa a aceitar o token no lugar do cookie, para o
  Chromecast: a API confere o mesmo token, com o prefixo do vídeo pedido. Para isso a API tem um conferidor do contrato
  em TypeScript, testado contra os vetores do Go. As linhas do master apontam `/s/<token>/...`.
- **Renovação.** Uma pausa de mais de 6 horas, ou um link vencido por qualquer motivo, dá 403 nos pedaços. O player,
  num erro fatal de rede, relê o detalhe do vídeo, troca o link e retoma na posição em que estava. O Chromecast não
  renova sozinho: passado o prazo, é transmitir de novo.

### O que acontece em `/s/*`

- A API repassa o pedido ao endereço interno do Go (`MEDIA_URL`) como veio (método, `Range`, `If-None-Match`,
  `If-Modified-Since`, `If-Range`) e devolve a resposta como saiu, sem conferir de novo; quem confere é o Go. Pedido
  cancelado fecha o repasse. Sem dependência nova (`node:http` basta).
- **Go fora do ar:** o repasse responde 503 com corpo fixo, e o master também, porque a API sabe da saúde do Go. O
  player mostra "O servidor de vídeo está fora do ar" no lugar do erro genérico, e tenta de novo de tempos em tempos.
- `/media/*` deixa de existir na API, inteiro: pôster de quadro, prévia, miniaturas e legendas também são arquivos da
  pasta de mídia e saem pelo Go. **O que fica na API:** os dois masters (texto montado do banco, agora com token), as
  rotas de faixas, versões e fila, `/images/*`, e a escrita na pasta de mídia pela conversão (ver "Limites").
- As três rotas saem da lista de públicas do teste de mundo fechado, e `/s/*` e os dois masters entram como "públicos
  com token".

### Revogação

- Ao sair, encerrar um aparelho, desligar a conta, repor ou redefinir a senha (os pontos de `sessions.ts:75-86`), a API
  marca a sessão como revogada até o fim da maior validade possível (agora + 7 h), na memória dela (para o master) e no
  Go (`POST /controle/revogar`). `revokeAccountSessions` hoje não devolve os ids (`updateMany`); passa a buscar antes.
- O próximo pedaço já recusa. O que o player já tem no buffer (até 60 s, `Player.svelte:183`) ainda toca. A TV de quem
  foi revogado para do mesmo jeito.
- O Go esquece as revogações num reinício. A API confere a saúde do Go de tempos em tempos; quando o tempo no ar dele
  volta a zero, ou ele volta depois de cair, a API reenvia as revogações das últimas 7 horas, lidas do banco (`revokedAt`
  das sessões). A memória da API se refaz do mesmo jeito na subida dela.
- Revogação pedida com o Go fora do ar fica na fila da API e vai quando ele voltar.

### Chromecast

Nada muda para ele com o endereço de hoje: recebe o master na origem da aba (`cast.ts:44`), agora com o token no
endereço, e busca os pedaços na mesma origem. O Go manda CORS `*`. Nunca foi conferido num aparelho com o link novo;
entra no roteiro de conferência.

### Legendas, imagens e prévias

Todas moram dentro de `<playable>/`, então o mesmo token as cobre: legendas pelo master; sprites das miniaturas pelo
caminho relativo ao `thumbs.vtt`; pôster de quadro e prévia em endereço assinado nas listas. As listas trazem um link
por vídeo e trocam de token a cada hora.

### O servidor de mídia como peça

- `apps/media` ganha os scripts dele, no molde dos de hoje (POSIX `sh`, `--dry-run`):
  - **instalar**: copia o binário para `apps/media/dist/`, cria o serviço (`friend-cine-media`, OpenRC no Alpine; os
    outros sistemas no molde de `scripts/unix/servico/`), liga no boot e inicia;
  - **configurar**: cria o `.env` da peça a partir do `.env.example`, gera os dois segredos (assinatura e controle) se
    faltarem e diz quais linhas a API precisa receber;
  - **implantar** (da máquina de desenvolvimento): compila para o servidor (`GOOS=linux CGO_ENABLED=0`, como no
    `apps/media/README.md:13-16`), envia o binário e o `.env` da peça por `scp` e reinicia o serviço. Mesmo jeito do
    `scripts/implantar.sh`: destino num arquivo fora do git, nenhum valor impresso.
- O `.env` da peça diz a pasta (`MEDIA_DIR`), os endereços e os segredos. No servidor de hoje: `MEDIA_DIR` igual à
  pasta de mídia da API, pública em `127.0.0.1:4100` (só a API alcança) e controle em `127.0.0.1:4101`.
- O `.env` da API ganha: `MEDIA_URL` (endereço interno dos dados, para o repasse), `MEDIA_CONTROL_URL`,
  `MEDIA_CONTROL_TOKEN`, `MEDIA_SIGNING_KEY` e `MEDIA_SIGNING_KEY_ID` (os mesmos valores da peça), `MEDIA_PUBLIC_URL`
  (vazio) e `MEDIA_DIR` (a pasta onde a conversão grava; padrão `DATA_DIR/media`, como hoje).
- Sem `MEDIA_URL`, a API sobe e o site funciona, mas nenhum vídeo toca e a saúde diz por quê. A API não supõe disco
  comum para servir: ela só fala com o Go pela rede.
- Na subida, a API confere que o Go responde, que a chave dele tem o id que ela usa (a saúde lista os ids) e que os dois
  enxergam a mesma pasta, enquanto estiverem na mesma máquina.
- O teto de conexões por IP do Go sobe bem acima do padrão no `.env` da peça: atrás do repasse, todo mundo chega de
  `127.0.0.1`.
- Em desenvolvimento, `npm run dev` passa a subir o Go como terceiro processo (aqui o Go 1.27.4 já está instalado). O
  modo simulado da web não muda.
- Compilar no servidor fica documentado como alternativa, sem instalar nada agora: `apk add go` e, se a versão do
  Alpine for menor que a 1.27 que o módulo pede, o Go baixa a 1.27 sozinho da internet.

### O dia do endereço próprio

Preencher `MEDIA_PUBLIC_URL` já troca os links. O que falta de segurança para isso ser prudente, como o dono disse:

- **Autenticação API↔mídia:** hoje o controle é um Bearer fixo, em texto se não houver TLS. Com o Go em outra máquina,
  o canal precisa de TLS (ou rede privada) e de um segredo que a API e a peça combinem na instalação, com troca sem
  queda (o Go já aceita duas chaves de assinatura; o token de controle não).
- **Endereço público com HTTPS:** página HTTPS não carrega vídeo de endereço HTTP. Pelo túnel, é um segundo endereço;
  se o túnel for o rápido, de endereço aleatório, não serve.
- **CORS:** hoje é `*`. Com origem própria, vale restringir à origem do site, mas o Chromecast pede de outra origem: o
  CORS precisa continuar aceitando o receptor.
- **Cast:** a TV passa a buscar direto no endereço da mídia; ele tem de ser alcançável da rede da TV.
- **Limite por IP real:** atrás de túnel ou proxy o Go vê o IP do túnel. Ele precisa ler o IP do visitante de um
  cabeçalho confiável, com a mesma regra de par confiável da API (`rooms/address.ts`), antes de valer o teto por IP.
- **Consumo indevido:** limite de banda por sessão e por sala, e alerta pelas métricas de bytes por sessão, que já
  existem.

## A direção: três peças

O que a resposta 2 e a 4 pedem e não cabe nesta frente. Ordem proposta:

1. **Esta frente.** Servidor de mídia como peça, link assinado, `/media` fechado. Destrava: vídeo atrás da conta, e a
   API já falando com a mídia só pela rede.
2. **Origem pública configurável para os links** (achado lateral do convite). É barata e independente: entra **nesta
   frente** como etapa própria (ver "Etapas"). Destrava: convite, redefinição e sala com o endereço de fora, e é a mesma
   configuração que o front separado vai precisar.
3. **O front como peça.** Implantado em separado, com o endereço da API na configuração dele e scripts próprios. Hoje a
   API serve o build da web (`app.ts:92`) e o cookie é `SameSite=Lax`, com a guarda recusando escrita de outra origem
   (`guard.ts:47`, `85-94`, `113`): front em outra origem pede CORS com credenciais na API e uma regra de origens
   aceitas. Destrava: a entrada pelo front, como o dono descreveu, e `implantar.sh` dividido por peça.
4. **Os arquivos de mídia no servidor de mídia de fato.** Hoje a API transcodifica com FFmpeg e grava no disco
   (`service.ts:600-743`), lê as playlists para medir (`hls.ts:7-8`) e apaga arquivos (`delete.ts:160-161`). Com a mídia em
   outra máquina, o envio e a conversão vão para lá: é a frente do trabalhador em Go e dos envios com link de escrita
   (`docs/backlog.md`, fases 2 e 3). Destrava: o servidor de mídia em outra máquina.
5. **O endereço próprio do Go**, com a segurança listada acima. Destrava: o vídeo fora do Node.

## Etapas (viram o plano)

Cada uma verde sozinha.

1. Go: o teste de revogação com o relógio relativo.
2. Servidor de mídia como peça: scripts de instalar, configurar e implantar em `apps/media`, serviço OpenRC, `.env` da
   peça. Publicável sozinha: o serviço sobe e responde à saúde, e nada o usa ainda.
3. API: conferidor e assinador do contrato (vetores), configuração `MEDIA_*`, links assinados no lugar de `/media`,
   master com token, repasse de `/s/*`, `MEDIA_PUBLIC_URL`, revogação (memória, controle, reenvio quando o Go reinicia),
   conferência do Go na subida, `/media` removido, teste de mundo fechado, log sem token, simulado e fixtures da web
   com os links novos. Publicável depois da etapa 2 instalada no servidor.
4. Web: o player renova o link num 403 e retoma na posição, mostra "O servidor de vídeo está fora do ar" no 503 e tenta
   de novo; roteiro de fumaça.
5. Origem pública para os links: `PUBLIC_URL` opcional na API, devolvido por `GET /auth/me`, usado no convite, na
   redefinição e no compartilhar sala. Independente das outras.
6. Medida e documentação: `friend-cine-carga` com o Go direto e pela API, contra a linha de base de `medidas.md`;
   README, `docs/instalacao.md`, `docs/midia.md`, `apps/media/README.md`; roteiro de conferência com o Chromecast de
   verdade, na LAN e pelo túnel.

## Implantação e volta

**Publicar, nesta ordem.**

1. Configurar a peça uma vez (gera os segredos) e copiar as linhas `MEDIA_*` para o `.env.producao` da API.
2. Implantar a peça pelo script dela: compila aqui, envia o binário e o `.env` dela, instala o serviço na primeira vez.
3. `scripts/implantar.sh tudo` para a API, como hoje.

**O que muda no servidor.** Um binário em `apps/media/dist/`, um `.env` da peça, e um serviço novo
(`/etc/init.d/friend-cine-media`, log em `/var/log/friend-cine-media.log`), escutando só em `127.0.0.1:4100` e `4101`.
Nenhuma porta nova para fora, nada instalado pelo gerenciador de pacotes.

**Desfazer.**

- A frente inteira: reverter os commits e publicar a API; volta o `/media` aberto, servido pela API. Os links
  assinados nas telas abertas param, e recarregar a página resolve. Depois, parar e tirar o serviço da peça
  (`rc-service friend-cine-media stop`, `rc-update del friend-cine-media`), apagar o binário e o `.env` dela.
- Só a peça, com a API nova no ar, não dá: sem o Go não há vídeo (é a decisão 3).

## Onde o desenho se afasta do que você respondeu

- **"As mídias do servidor seriam movidas para dentro do servidor de mídia":** nesta frente, não de fato. O código obriga
  a API a escrever na pasta (a conversão com FFmpeg, a medida das playlists e o apagar acontecem na API). A pasta passa a
  ser configurada e descrita como do servidor de mídia, mas a API continua gravando nela, e por isso as duas peças têm
  de ficar na mesma máquina até a frente do trabalhador. Custo: o "servidor de mídia completo" só chega com a frente 4.
- **"3 mono repo":** fica como três peças com scripts próprios dentro deste repositório. Separar em três repositórios
  git quebraria o pacote `shared`, que a API e a web dividem (`packages/shared`), e o contrato do token, que a API e o Go
  dividem (`apps/media/contrato`). Custo de manter junto: nenhum para esta frente; a divisão, se o dono quiser, é tarefa
  própria.
- **Sem reserva, com Windows:** quem instala pelo `instalar.bat` hoje roda só a API (`scripts/windows/iniciar.ps1:69`, `npm start`).
  Sem reserva, essa instalação fica sem vídeo até o servidor de mídia entrar nos scripts do Windows. Proponho que o
  `iniciar.ps1` suba o Go junto, compilado na instalação se houver Go, e que, sem ele, a tela diga que o vídeo depende do
  servidor de mídia. Custo: o Windows passa a exigir o Go para ter vídeo.

## Perguntas que só o dono responde

1. **Windows sem o Go.** Quem instala pelo Windows hoje não tem Go.
   - a) **O instalador do Windows instala o Go (perguntando antes, como faz com o Node e o FFmpeg) e compila o servidor
     de mídia (recomendada).** O vídeo continua funcionando para quem usa Windows.
   - b) O Windows fica sem vídeo até haver um binário pronto para baixar.

## Fica para quem constrói

- Nomes do prefixo `/s` no shared (`BACKEND_PREFIXES`, `packages/shared/src/api/prefixes.ts:11`, que já leva o
  repasse do Vite em `apps/web/vite.config.ts:31-33`), do endereço do master com token e das variáveis novas.
- Como o assinador chega às funções do catálogo e da mídia.
- O repasse sem dependência nova, com conexões reaproveitadas, sem cabeçalhos de salto.
- Intervalo da conferência de saúde do Go e a espera entre tentativas.
- Como conferir que a API e o Go enxergam a mesma pasta (por exemplo, a API grava um arquivo de sonda e o pede ao Go
  por link assinado).
- Tirar o token do log de pedidos da API (o Go já não registra).
- Formato exato dos scripts da peça, dentro do molde de `scripts/unix/`.

## Limites que continuam

- O vídeo depende de dois processos: API e servidor de mídia. Qualquer um fora do ar para o vídeo.
- A API grava na pasta de mídia: as duas peças ficam na mesma máquina até a frente do trabalhador.
- O token vai no endereço: o log de pedidos da API precisa tirá-lo, e um link copiado vale para quem o receber até
  vencer ou até a sessão de quem copiou ser revogada.
- O Go esquece as revogações ao reiniciar. Entre o reinício e a próxima conferência de saúde da API, uma sessão revogada
  nas últimas 7 horas volta a tocar.
- `npm run admin:repor` roda fora do serviço: as sessões que ele encerra perdem o vídeo no próximo reinício da API ou em
  até 7 horas.
- O que já está no buffer do player (até 60 s) toca depois da revogação.
- Atrás do repasse e do túnel, o Go vê todo mundo como `127.0.0.1`: o teto de conexões por IP vira um teto geral, e as
  métricas de bytes ficam por sessão, não por endereço.
- Os bytes do vídeo passam pelo Node enquanto `MEDIA_PUBLIC_URL` estiver vazio.
- A TV não renova o link: mais de 6 horas de pausa pede transmitir de novo.
- Trocar o segredo derruba os links abertos; a troca sem queda não está nesta frente.

## Achados laterais

- **Links do convite, da redefinição e da sala saem com a origem da aba.** `inviteLink` e `resetLink`
  (`apps/web/src/lib/admin/invites.ts:5-6`), chamados com `location.origin` em `routes/admin/convites/+page.svelte:41`
  e `routes/admin/contas/+page.svelte:43`; o "compartilhar sala" faz igual (`lib/sala/ShareDialog.svelte:14`). Quem
  gera o link pela LAN entrega um endereço que não abre de fora; o dono trocou à mão. Menor solução: `PUBLIC_URL`
  opcional no `.env` da API, devolvido por `GET /auth/me` (que já diz se o e-mail está ligado,
  `apps/api/src/auth/routes.ts:99`), e as três telas usando `publicUrl ?? location.origin`. Entra nesta frente como a
  etapa 5.
- **O teste do Go era uma bomba-relógio** (ver "O teste do Go que falha"). Outros testes com "agora" fixo no mesmo
  pacote não podam pelo relógio real; só este mistura os dois.
- **O OpenRC não reinicia o serviço quando ele cai** (`friend-cine.openrc` sem supervisão; `docs/instalacao.md:48` diz que
  só o systemd reinicia). Vale para a API de hoje e vai valer para o serviço novo da mídia se ele seguir o mesmo molde;
  o `supervise-daemon` do OpenRC resolveria os dois.
- **Pendente desde o núcleo:** a comparação do Go com a rota `/media` da API nunca foi medida (`medidas.md:75`). A
  etapa 6 a faz.
