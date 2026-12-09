# Mídia pelo servidor em Go

Terceira frente da plataforma, depois das contas e do progresso na conta. Estado: aguardando a aprovação do dono.
Continua `docs/design/2026-12-08-servidor-de-midia-design.md` ("Frentes seguintes", itens 1 e 3) e fecha o que
`docs/design/2026-12-09-contas-convite-e-login-obrigatorio-design.md` deixou aberto de propósito.

## Por quê

O site inteiro pede conta, menos o vídeo. Os dois `master.m3u8` e tudo em `/media` ficaram abertos porque o
Chromecast não manda o cookie da sessão: quem adivinhar o número de um vídeo baixa o filme sem conta, e quem foi
desligado continua com o endereço funcionando. Ao mesmo tempo, o núcleo do servidor de mídia em Go está pronto e
medido, mas não serve nada. Esta frente liga as duas pontas: a API assina um link por pessoa, e o Go entrega os
arquivos conferindo esse link, sem cookie, o que mantém a TV funcionando.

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
  pedaços, sprites, pôster e prévia.
- Uma chave só, lida do ambiente na subida (`cmd/friend-cine-media/main.go:102`). Chaves trocadas e revogações vivem
  só na memória (`README.md:113-114`, `internal/assinatura/conferidor.go:43`): um reinício esquece as revogações.
- Controle: saúde, métricas, chaves, revogar (prazo de até 30 dias), aquecer, encerrar (`internal/controle/controle.go:79-84`,
  `32`, `204`). Modo `--vigiado`: encerra quando a entrada padrão fecha, para a API ser o pai (`main.go:143-149`).
- Padrões: pública em `0.0.0.0:4100`, controle em `127.0.0.1:4101`, teto de 256 conexões por IP (`apps/media/README.md:37-48`).
- A comparação com a rota `/media` da API não foi feita (`apps/media/docs/medidas.md:75`).

**Sessões.** Duram 30 dias, renovadas pelo uso (`apps/api/src/auth/sessions.ts:6`, `62-72`). Toda saída passa por
`revokeSession` ou `revokeAccountSessions` (`sessions.ts:75-86`): sair, encerrar aparelho, desligar conta, repor
senha, redefinir (`admin/accounts.ts:125`, `144`, `176`, `admin/sessions.ts:35`, `auth/me.ts:51`, `auth/register.ts:134`,
`auth/routes.ts:90`, `126`). A exceção é `npm run admin:repor`, que roda em outro processo, com o serviço no ar
(`apps/api/scripts/admin-repor.ts:1-2`, `auth/seed.ts:53`).

**Implantação.** `scripts/implantar.sh:45` só roda `friend-cine.sh update` no servidor, que faz pull, cópia do banco,
`npm ci`, build e restart (`scripts/unix/atualizar.sh:26-54`). Nada compila nem instala Go. O serviço OpenRC roda só o
`node` (`scripts/unix/servico/friend-cine.openrc:5-6`) e não reinicia sozinho; só o systemd reinicia
(`docs/instalacao.md:48`).

**Exposição fora da LAN.** O Friend Cine escuta uma porta só e quem expõe é o dono, com túnel, proxy ou VPN
(`README.md:73`). O código prevê o túnel da Cloudflare (`TRUST_CF_CONNECTING_IP`, `.env.example:63-65`,
`apps/api/src/config.ts:35-36`) e lê `X-Forwarded-Proto` de par confiável (`guard.ts:37-42`). Não existe `PUBLIC_URL`
nem `ALLOWED_ORIGINS` no código de hoje: todo endereço que a web gera sai de `location.origin`.

### O teste do Go que falha

`TestRevogarComTokenNoCache` (`internal/assinatura/conferidor_test.go:161-178`) falha em "revogação encurtada" com
Go 1.27.4 no Windows. Não é do Windows: é o relógio. O teste usa um "agora" fixo, 2026-12-09 12:00 UTC
(`internal/assinatura/token_test.go:23`), mas `Revogar` poda as revogações vencidas pelo relógio do sistema
(`conferidor.go:85-100`, `time.Now()`). Desde 12:01 UTC de hoje, a primeira revogação (`agora+60`) já está no passado
para o relógio real; a segunda chamada a poda e grava a mais curta (`agora+10`), e a conferência em `agora+30` dá `ok`.
O teste passava quando foi escrito (2026-12-08) e passa a falhar em qualquer máquina a partir de agora.

Conferido numa cópia descartável do pacote: com o "agora" do teste igual ao relógio real, passa; atrasado 120 s,
falha do mesmo jeito; atrasado 30 s, passa. O código de produção está certo (o servidor usa o mesmo relógio para podar
e para conferir). Conserto: o teste usa um "agora" relativo ao relógio real, ou `Revogar` recebe o instante de quem
chama. Os demais testes passam.

## Objetivos

- A API assina, para quem tem sessão, um link por pessoa e por vídeo.
- Os dois `master.m3u8` e `/media/*` deixam de ser abertos: sem link válido, nada sai.
- Player, sala, prévias, miniaturas, pôsteres de quadro e legendas tocam pelo link novo.
- Chromecast continua funcionando, na LAN e pelo túnel, como hoje.
- Quem sai, tem o aparelho encerrado ou a conta desligada perde o vídeo na hora; no pior caso, em até 7 horas.
- A API sobe e vigia o processo do Go, sem serviço novo para instalar.
- Publicar sem o Go no servidor não quebra o vídeo.

## Fora desta frente

- Servidor de mídia em outra máquina e endereço próprio para ele (fica preparado; ver "Caminhos").
- Troca periódica da chave de assinatura (o Go já aceita duas chaves; a API não usa ainda).
- Envios dos trabalhadores, link de escrita, aquecimento automático quando a sala começa.
- Mover a pasta de dados ou dividir o `.env` por peça.
- `/images/*`, que já pede sessão.
- Convidado que só vê a sala (`docs/backlog.md`).

## O que faria desta frente um fracasso

- A TV parar de tocar, na LAN ou pelo túnel.
- Um filme cair no meio porque o link venceu ou porque o serviço reiniciou.
- Token ou segredo aparecendo em log, métrica ou resposta de erro. Atenção: o log de pedidos da API registra o
  endereço inteiro de cada pedido (`apps/api/src/app.ts:55`, logger padrão do Fastify).
- Quem foi desligado continuar assistindo além do prazo dito aqui.
- Publicar e o vídeo não tocar porque o binário do Go não está no servidor.
- Ficar mais lento que hoje na LAN.

## Caminhos considerados

**Por onde o navegador chega ao Go.**

1. **Mesma origem (escolhido).** Os links ficam no próprio endereço do site, `/s/<token>/<caminho>`, relativos, como
   `/media` hoje. A API recebe `/s/*` e repassa ao Go, que escuta só em `127.0.0.1`. Funciona na LAN, pelo túnel e no
   Chromecast sem configuração nenhuma, e o `cast.ts` não muda. Custo: os bytes do vídeo ainda passam pelo Node
   (só repassados; quem confere e lê o disco é o Go), e esse custo não está medido. Se o túnel tiver endereço fixo, uma
   regra de caminho no túnel (`/s/` direto para `127.0.0.1:4100`) tira o Node do caminho para quem vem de fora, sem
   mudar código. Mais tarde, com o Go em outra máquina, os links ganham uma origem configurável: é acréscimo, não refação.
2. **Origem própria do Go.** O navegador fala direto com a porta 4100 na LAN e com um segundo endereço público pelo
   túnel. Os bytes nunca passam pelo Node, como o backlog descreve. Custo: um segundo endereço HTTPS no túnel (uma
   página HTTPS não carrega vídeo de endereço HTTP), a porta 4100 aberta na LAN, e a API escolhendo a origem a cada
   pedido (LAN ou túnel) pelo `Host`, o que pede uma origem pública configurada, a mesma do achado do convite. Com
   túnel rápido (endereço aleatório a cada partida), seriam dois endereços aleatórios para casar.
3. **Go na frente de tudo.** O Go escuta a porta do site e repassa à API o que não é `/s/`. Uma origem, sem bytes no
   Node. Custo: o site inteiro passa a depender do Go; a API veria todo pedido vindo de `127.0.0.1`, o que quebra a
   regra de endereço do visitante e do HTTPS (`guard.ts:33-42`, `rooms/address.ts`); e o Go ganharia proxy de
   WebSocket e de envio retomável. Descartado.

**Quem sobe o processo.**

1. **A API, como processo filho (escolhido).** O modo `--vigiado` foi feito para isso. Vale igual no OpenRC, no
   systemd, no macOS, no Windows (`iniciar.bat`) e em `npm run dev`, sem modelo de serviço novo. A API passa ao filho a
   chave e o token de controle pelo ambiente, sabe quando ele reiniciou e reenvia as revogações. Também cobre o OpenRC,
   que não reinicia nada sozinho.
2. **Um serviço próprio.** Três modelos novos (OpenRC, systemd, launchd), mais o Windows, mais a chave combinada entre
   dois `.env`. Só vale quando o Go for para outra máquina.

## Como funciona

### O link

- Formato e regras do contrato v1, sem mudança no Go: `p` = `<playable>/` (o vídeo inteiro), `s` = id da sessão (o
  número da linha, nunca o token do cookie), `m` = `r`.
- Validade: no mínimo 6 horas, arredondada para cima até a hora cheia (6 a 7 horas). O mesmo link vale a hora inteira,
  o que deixa o cache do navegador trabalhar; cobre o filme mais longo com folga de pausa. O token não prende IP: o
  Chromecast pede de outro endereço que o navegador.
- A API assina onde hoje escreve `/media`: um ponto só, no lugar de `mediaUrl` e de `playableMediaUrls`, recebendo a
  sessão do pedido. Quem chama: `getPlayable`, o master, as listas e o título do catálogo.
- O master continua na API (ele é montado do banco a cada pedido), mas passa a aceitar o token no lugar do cookie,
  para o Chromecast: a API confere o mesmo token, com o prefixo do vídeo pedido. As linhas do master apontam
  `/s/<token>/...`; as playlists de cada faixa apontam os pedaços por caminho relativo e herdam o token.
- **Renovação.** Uma pausa de mais de 6 horas, ou um link vencido por qualquer motivo, dá 403 nos pedaços. O player,
  num erro fatal de rede, relê o detalhe do vídeo, troca o link e retoma na posição em que estava. O Chromecast não
  renova sozinho: passado o prazo, é transmitir de novo.

### O que acontece em `/s/*`

- A API tem um conferidor do contrato em TypeScript (o master precisa dele de qualquer jeito), testado contra os
  vetores do Go.
- **Go no ar:** a API repassa o pedido como veio (método, `Range`, `If-None-Match`, `If-Modified-Since`, `If-Range`) e
  devolve a resposta como saiu, sem conferir de novo; quem confere é o Go. Pedido cancelado fecha o repasse.
- **Go fora do ar ou sem binário:** a própria API confere o token e serve o arquivo com o estático que já existe, com
  os mesmos cabeçalhos de hoje (`plugin.ts:46-48`). Os links são os mesmos: o player não percebe a troca.
- `/media/*` deixa de existir. As três rotas saem da lista de públicas do teste de mundo fechado, e `/s/*` e os dois
  masters entram como "públicos com token".

### Revogação

- Ao sair, encerrar um aparelho, desligar a conta, repor ou redefinir a senha (os pontos de `sessions.ts:75-86`), a API
  marca a sessão como revogada até o fim da maior validade possível (agora + 7 h), na memória dela e no Go
  (`POST /controle/revogar`). `revokeAccountSessions` hoje não devolve os ids (`updateMany`); passa a buscar antes.
- O próximo pedaço já recusa. O que o player já tem no buffer (até 60 s, `Player.svelte:183`) ainda toca. A TV de quem
  foi revogado para do mesmo jeito.
- A memória do Go some num reinício: ao subir (ou ressubir) o Go, a API manda as revogações das últimas 7 horas,
  lidas do banco (`revokedAt` das sessões), antes de repassar qualquer pedido a ele. A memória da API se refaz do mesmo
  jeito na subida.
- O socket da sala já tira quem perdeu a sessão em até 60 s (desenho das contas).
- Sessão que vence por tempo não precisa de revogação: o link dela dura no máximo 7 horas.

### Chromecast

Nada muda para ele: recebe o master na origem da aba (`cast.ts:44`), agora com o token no endereço, e busca os pedaços
na mesma origem. O Go e o estático da API mandam CORS `*`. Nunca foi conferido num aparelho com o link novo; entra no
roteiro de conferência.

### Legendas, imagens e prévias

Todas moram dentro de `<playable>/`, então o mesmo token as cobre: legendas pelo master; sprites das miniaturas pelo
caminho relativo ao `thumbs.vtt`; pôster de quadro e prévia em endereço assinado nas listas. As listas trazem um link
por vídeo; trocam de token a cada hora.

### O processo do Go

- A API procura o binário em `apps/media/dist/` (`friend-cine-media` ou `.exe`). Sem ele, registra uma linha no log e
  fica no modo sem Go.
- Sobe o filho com `--vigiado`, ambiente mínimo e explícito: pasta de mídia (`DATA_DIR/media`), pública em
  `127.0.0.1:4100`, controle em `127.0.0.1:4101`, chave, token de controle e um teto de conexões por IP bem acima do
  padrão (pelo repasse da API e pelo túnel, todo mundo chega de `127.0.0.1`). O log JSON do filho entra no log da API.
- Confere a saúde, reenvia as revogações e só então passa a repassar. Se o filho cai, volta ao modo sem Go na hora e
  tenta subir de novo com espera crescente.
- A chave de assinatura e o token de controle: se o `.env` não trouxer, a API gera na primeira subida e guarda num
  arquivo dentro de `DATA_DIR`, só legível pelo usuário do serviço. Assim os links sobrevivem a um reinício e o dono não
  configura nada.

## Implantação e volta

**Publicar.**

1. O binário do Go chega ao servidor em `apps/media/dist/` (ver a pergunta 2), com permissão de execução.
2. `scripts/implantar.sh update`, como hoje. O `.env` não precisa de chave nova.
3. Se o túnel tiver endereço fixo, a regra de caminho `/s/` para `127.0.0.1:4100` é opcional, e pode vir depois.

**O que muda no servidor.** Um processo a mais, filho do `node`, escutando só em `127.0.0.1:4100` e `4101`; um arquivo
de segredo em `DATA_DIR`; o log do Go dentro do log do serviço. Nenhuma porta nova para fora, nenhum serviço novo.

**Desfazer.**

- Só o Go: apagar ou renomear o binário e reiniciar o serviço. A API serve `/s/*` sozinha, com os mesmos links.
- A frente inteira: reverter os commits e publicar. Volta o `/media` aberto; os links assinados que estiverem em
  telas abertas param, e recarregar a página resolve.

## Etapas (viram o plano)

1. Go: o teste de revogação com o relógio relativo. Verde sozinho.
2. API: conferidor e assinador do contrato (vetores), segredo gerado e guardado, links assinados no lugar de `/media`,
   master com token, `/s/*` servido pela própria API, revogação na memória e nos pontos de saída, `/media` fechado,
   teste de mundo fechado, log sem token. Simulado e fixtures da web com os links novos. **Publicável sozinha**: já
   fecha o vídeo, sem o Go no servidor.
3. Web: o player renova o link num erro fatal e retoma na posição; roteiro de fumaça.
4. API: sobe e vigia o Go, repassa `/s/*` a ele, volta ao modo sem Go quando ele cai, reenvia as revogações. Medida com
   `friend-cine-carga` em três jeitos: Go direto, pela API e no modo sem Go, contra a linha de base de `medidas.md`.
5. Implantação e documentação: o binário chega ao servidor, README, `docs/instalacao.md`, `docs/midia.md`,
   `apps/media/README.md`, e o roteiro de conferência com o Chromecast de verdade, na LAN e pelo túnel.

## Perguntas que só o dono responde

1. **Por onde o vídeo chega ao navegador?**
   - a) **Mesma origem, a API repassa ao Go (recomendada).** Zero configuração, Chromecast igual a hoje. Os bytes
     passam pelo Node, num custo ainda não medido; a etapa 4 mede.
   - b) Origem própria do Go. O vídeo nunca passa pelo Node, mas pede um segundo endereço HTTPS no túnel, a porta 4100
     aberta na LAN e a origem pública configurada na API.
2. **Onde o Go é compilado para a produção?**
   - a) **Na máquina de desenvolvimento, e o `implantar.sh` envia o binário (recomendada).** O Go 1.27.4 já está
     instalado aqui; nada se instala no servidor. Custo: quem rodar `friend-cine.sh update` direto no servidor não
     atualiza o Go (o contrato é versionado, então um binário antigo continua funcionando).
   - b) No servidor, no `update`, com `apk add go`. Instala o Go na produção; se a versão do Alpine for menor que a
     1.27 que o módulo pede, o Go baixa a 1.27 sozinho da internet.
   - c) Por enquanto, nenhum: a produção roda no modo sem Go, já com o vídeo fechado (etapa 2), até decidir.
3. **Com o Go fora do ar, o vídeo continua?**
   - a) **Sim, a API serve com a mesma conferência (recomendada).** Ninguém fica sem vídeo por causa do Go, e quem
     instala sem Go (Windows, por exemplo) continua assistindo. Custo: dois caminhos para servir, ambos testados.
   - b) Não, para até o Go voltar. Menos código, mas um binário ausente na publicação derruba todo vídeo.
4. **Como os amigos de fora chegam hoje?** Túnel com endereço fixo, túnel rápido (endereço aleatório) ou outro proxy.
   Com o caminho recomendado isso só decide se vale a regra de caminho `/s/` no túnel (só existe em túnel de endereço
   fixo). Com a origem própria do Go, decide se ela é possível.

## Fica para quem constrói

- Nomes do prefixo `/s` no shared (`BACKEND_PREFIXES`, `packages/shared/src/api/prefixes.ts:11`, que já leva o
  repasse do Vite em `apps/web/vite.config.ts:31-33`), do endereço do master com token e das variáveis novas.
- Como o assinador chega às funções do catálogo e da mídia.
- O repasse sem dependência nova (o `node:http` basta), com conexões reaproveitadas.
- Espera entre tentativas de subir o Go e o intervalo da conferência de saúde.
- Onde fica o arquivo do segredo e o nome dele.
- Tirar o token do log de pedidos da API (o Go já não registra).

## Limites que continuam

- Um link copiado vale para quem o receber até vencer ou até a sessão de quem copiou ser revogada.
- `npm run admin:repor` roda fora do serviço: as sessões que ele encerra perdem o vídeo no próximo reinício do serviço
  ou em até 7 horas.
- O que já está no buffer do player (até 60 s) toca depois da revogação.
- Pelo repasse e pelo túnel, o Go vê todo mundo como `127.0.0.1`: o teto de conexões por IP vira um teto geral, e as
  métricas de bytes ficam por sessão, não por endereço.
- A TV não renova o link: mais de 6 horas de pausa pede transmitir de novo.
- A troca de chave não acontece nesta frente: trocar o segredo derruba os links abertos.

## Achados laterais

- **Links do convite, da redefinição e da sala saem com a origem da aba.** `inviteLink` e `resetLink`
  (`apps/web/src/lib/admin/invites.ts:5-6`), chamados com `location.origin` em `routes/admin/convites/+page.svelte:41`
  e `routes/admin/contas/+page.svelte:43`; o "compartilhar sala" faz igual (`lib/sala/ShareDialog.svelte:14`). Quem
  gera o link pela LAN entrega um endereço que não abre de fora; o dono trocou à mão hoje. Menor solução: uma origem
  pública opcional no `.env` da API (`PUBLIC_URL`), devolvida por `GET /auth/me` (que já diz se o e-mail está ligado, `apps/api/src/auth/routes.ts:99`),
  e as três telas usando `publicUrl ?? location.origin`. Esta frente não precisa dela no caminho recomendado (os links de
  vídeo são relativos); com a origem própria do Go, precisaria da mesma configuração.
- **O teste do Go era uma bomba-relógio** (ver "O teste do Go que falha"). Outros testes com "agora" fixo no mesmo
  pacote não podam pelo relógio real; só este mistura os dois.
- **O OpenRC não reinicia o serviço quando ele cai** (`friend-cine.openrc` sem supervisão; `docs/instalacao.md:48` diz que
  só o systemd reinicia). Vale para a API de hoje, independente desta frente.
- **Pendente desde o núcleo:** a comparação do Go com a rota `/media` da API nunca foi medida (`medidas.md:75`). A
  etapa 4 a faz de passagem.
