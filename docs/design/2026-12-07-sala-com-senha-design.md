# Sala com senha opcional

Data: 2026-12-07 · Status: aprovado pelo dono em 2026-12-07

## Por quê

Toda sala hoje é aberta: aparece na tela inicial e qualquer um com o endereço entra. O dono às vezes manda o
link de uma sala para quem não é do grupo e quer poder fechar a sala com uma senha, sem complicar o uso
entre amigos. O convite já pode levar a senha, para quem recebe entrar direto.

## Decisões do dono (2026-12-07, ao pé da letra no essencial)

- "na criação peço uma senha numerica, aceitando de 0 a 9 de até 6 digitos" — opcional.
- "na hora de compartilhar abre um modalzinho com link, e default uma opção marcada enviar com a senha, se
  marcada ou desmarcada remove ali da url [...] e um botão de compartilhar".
- Quem recebe digita o apelido (tela que já existe); "se ela receber sem senha, ela digita, se recebeu com
  senha ela ja entra na sala".
- Quem recebe o link de uma sala que acabou vê que ela não existe mais (comportamento atual, mantido).
- "por enquanto a proposta é ser aberta": o site continua sem login. Autenticação, cargos e permissões ficam
  para depois (ver "Fica para depois").

## Metas e não-metas

- Meta: senha opcional por sala, convite com ou sem a senha, entrada direta com o convite completo.
- Não-meta: proteger os vídeos (`/media`), as imagens, os envios, o catálogo ou a edição. Com o site aberto,
  a senha protege só a entrada na sala: presença, chat e controle do player.
- Antimeta: a senha aparecer em log do servidor, do túnel, na Atividade ou em resposta da API.

## Desenho

- **Criar:** campo opcional "Senha" na criação da sala, só dígitos 0–9, exatamente 6 (decisão do dono em 2026-12-07: "é mais facil obrigar 6 caracteres e pronto"; antes era de 1 a 6). Vazio = sala
  aberta, como hoje. Validação no contrato (`packages/shared`), no servidor e na tela.
- **Guardar:** a senha vive só na memória do servidor, junto da sala (`apps/api/src/rooms/registry.ts`), e
  some quando a sala fecha. Comparação em tempo constante (`timingSafeEqual`, como a chave do dono).
  Nunca sai em resposta (o `RoomSchema` público ganha só `hasPassword: boolean`), em log nem na Atividade
  (que registra apenas que a sala tem senha).
- **Entrar:** a conferência é no `room:join` do canal ao vivo (`apps/api/src/rooms/socket.ts`). Sala com
  senha e senha ausente ou errada → erro próprio, que a tela trata pedindo a senha. Limite: 5 erros por sala
  e por endereço de origem, depois 5 minutos de espera, com mensagem dizendo quanto falta.
- **Dono:** entra sem digitar (a chave de dono no navegador basta). O navegador do dono guarda a senha junto
  da chave (`apps/web/src/lib/sala/owner.ts`), para poder compartilhá-la.
- **Senha no endereço:** vai no fragmento, `/sala/<id>#senha=123456`, nunca em `?senha=`: o fragmento não
  chega ao servidor nem ao túnel (o log do Fastify grava a URL com a query). Ao entrar, a tela usa a senha e
  tira o fragmento da barra de endereço (`history.replaceState`). Quem entrou com a senha a guarda na aba,
  para compartilhar.
- **Compartilhar:** o "Copiar link" do cabeçalho da sala (`RoomHeader.svelte`) vira um botão que abre uma
  janela com o link, a opção "Enviar com a senha" (marcada por padrão, só aparece se este navegador conhece
  a senha) e os botões "Copiar" e "Compartilhar" (este usa o compartilhar do sistema, `navigator.share`,
  quando existe). Marcar ou desmarcar a opção atualiza o link na hora.
- **Lista de salas:** sala com senha aparece com um cadeado (tela inicial e `/salas`); entrar pede a senha.
- **Sala que acabou:** continua "Sala não encontrada" e os avisos de encerrada/vazia/apagado, também para
  salas com senha.

## Pontos de entrada conferidos (2026-12-07, código da `main`)

| Entrada | Com a senha |
|---|---|
| `room:join` (socket `/rooms`) | barra sem a senha certa |
| demais eventos do socket `/rooms` (play, seek, chat…) | só valem para quem entrou pelo `room:join` (já é assim) |
| `GET /api/v1/rooms`, `GET /api/v1/rooms/:id` | seguem abertos; devolvem `hasPassword`, nunca a senha |
| `POST /api/v1/rooms` | aceita `password` opcional |
| `DELETE /api/v1/rooms/:id` | continua exigindo a chave do dono |
| `/media`, `/images`, `/uploads`, resto da API, socket `/jobs` | não mudam (site aberto, decisão do dono) |

O plano confere esta tabela no código antes de executar: um evento de socket que não passe pela entrada
seria uma porta lateral.

## Fica para depois (backlog)

- Login para o site, cargos e permissões (quem edita, quem apaga, quem envia), e com isso proteger `/media`
  e o catálogo. O dono decidiu que não é o foco agora.
- Convidado que só vê a sala e nada do resto do site (depende do login).

## Deixado para quem constrói

- Texto exato das mensagens e o visual do cadeado e da janela (seguir `docs/design/2026-12-05-web-sistema-visual.md`).
- Onde a conta de tentativas vive (memória do registro de salas é o natural) e como o endereço de origem é
  lido atrás do túnel (confira `trustProxy` e o cabeçalho que o Cloudflare manda; sem isso, todos os
  convidados pelo túnel teriam o mesmo endereço).
