# Sala com senha opcional: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** senha numérica opcional por sala, conferida no `room:join`, com limite de tentativas, entrada
direta pelo convite com `#senha=`, janela de compartilhar com ou sem a senha e cadeado nas listas.

**Arquitetura:** o contrato (`packages/shared`) ganha `RoomPassword`, `hasPassword` e os códigos de erro; o
registro de salas guarda a senha e a conta de erros na própria sala (memória, some com ela); o socket lê o
endereço de origem e repassa ao registro. Na web, um módulo puro trata o fragmento e o link, o `owner.ts`
guarda a senha, a sincronia a envia no `room:join`, e as telas pedem, usam e compartilham.

**Tecnologia:** Fastify 5, Socket.io, Zod, SvelteKit 3 (Svelte 5 runes), Vitest, MSW no simulado.

**Spec:** `docs/design/2026-12-07-sala-com-senha-design.md`

**Conferido em:** 70bcffb docs: desenho da sala com senha opcional (convite com ou sem a senha)

## Global Constraints

- Senha: só dígitos 0–9, 1 a 6 caracteres (`/^\d{1,6}$/`), guardada como texto (zeros à esquerda contam:
  `007` ≠ `7`). Vazio = sala aberta.
- Comparação em tempo constante (`timingSafeEqual`, a função `sameKey` que já existe no registro).
- Limite: 5 erros por sala e por endereço de origem, depois 5 minutos de espera; durante a espera até a senha
  certa é barrada; a mensagem diz quanto falta. Senha ausente não conta como erro.
- Dono (chave de dono válida) entra sem senha e não mexe na conta de erros.
- A senha no endereço vai só no fragmento `#senha=`, nunca em `?senha=`; a tela tira o fragmento da barra.
- O site continua aberto: `/media`, `/images`, `/uploads`, catálogo, edição e o socket `/jobs` não mudam.
- Não muda o banco: nada de migração nem `db:migracao`.
- Arquivos do checkout estão em CRLF na árvore (índice em LF): preserve o fim de linha de cada arquivo que
  editar; arquivo novo em LF.
- `npm run check` inteiro verde antes de cada commit. Commits sem `Co-Authored-By` e sem mencionar IA.
- Não tocar em arquivos de editor/mídia (outra sessão trabalha neles).

### Por onde mais este dado aparece

Tirado de busca por `ownerKey`, `RoomSchema`, `recordActivity`, `room:welcome` e `app.log` em `apps/api/src` e
`apps/web/src`.

| Dado | Onde é gravado ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| senha | corpo do `POST /api/v1/rooms` | JSON | servidor (o log do Fastify grava método e URL, nunca o corpo) |
| senha | `RoomRec.password` em `registry.ts` | texto em memória | só o registro; some no `close`/`dispose` |
| senha | carga do `room:join` | evento do socket | servidor; nenhum `app.log` leva a carga |
| `hasPassword` | `view()` do registro → `listRooms`, `getRoom`, resposta do `createRoom`, `room:welcome.room`, `after` da Atividade | booleano | todos |
| senha | navegador do dono: `localStorage` (`friend-cine:senha:<id>`); de quem entrou com ela: `sessionStorage` | texto | esse navegador / essa aba |
| senha | fragmento `#senha=` do convite e o link da janela de compartilhar (área de transferência, `navigator.share`) | URL | quem recebe o convite; o fragmento não chega ao servidor |
| endereço de origem | `clientAddress()` no socket → chave da conta de erros | texto em memória | só o registro |

"Nunca sai por aqui", cada uma com teste nomeado na Tarefa 1: resposta do `createRoom`, `getRoom` e
`listRooms` (`senha nunca sai nas respostas`); Atividade (`a Atividade registra só que a sala tem senha`);
`room:welcome` e `room:error` (`welcome e erros não trazem a senha`). Log do servidor: sem teste, porque o
`buildApp` não aceita destino de log e a conferência é por leitura — nenhuma chamada nova a `app.log` leva a
carga do evento ou o corpo, e o serializador padrão do Fastify não grava corpo.

## Review Focus

- Senha com zeros à esquerda (`007`): entra com `007`, é recusada com `7` — teste na Tarefa 1.
- Convidados atrás do túnel: cada `CF-Connecting-IP` conta separado; um convidado bloqueado não bloqueia os
  outros — testes de `clientAddress` e do limite por endereço na Tarefa 1.
- Espera termina em 5 minutos exatos, contados do 5º erro — teste com o relógio falso na Tarefa 1.
- Convite com fragmento inválido (`#senha=abc`, 7 dígitos): ignorado, a tela pede a senha, e o fragmento sai
  da barra do mesmo jeito — teste do leitor na Tarefa 2; a barra é conferida no simulado (Tarefa 3).
- Senha guardada na aba que ficou errada: a tela esquece a senha, pede de novo com "Senha errada" e não entra
  em laço de reconexão — tela da Tarefa 3, conferida no simulado com a sala `sala-trancada`.

## Pontos de entrada conferidos (código de 70bcffb)

Confere a tabela do desenho: cada evento de sala passa por `act()` do registro, que exige
`memberRoom.get(socket.id)` e `rec.members.has(socket.id)`, e só o `join()` grava os dois.

| Entrada | Onde | Com a senha |
|---|---|---|
| `room:join` | `socket.ts` → `registry.join` | confere a senha antes de `leave`/`members.set` |
| `room:play`, `pause`, `seek`, `buffering`, `ready`, `chat`, `controls` | `socket.ts` → `registry.*` → `act()` | `INVALID` sem `join` aceito (teste na Tarefa 1) |
| `time:ping` | `socket.ts` | não toca sala nenhuma (só o relógio) |
| difusão `room:*` | `ns.to(roomId)` | só sockets que fizeram `socket.join(roomId)`, que vem depois do `join` aceito |
| `GET /rooms`, `GET /rooms/:id`, `POST`, `DELETE` | `routes.ts` | como no desenho |

## Endereço de origem atrás do túnel (decisão)

Não há `trustProxy`, e ele nem alcançaria o socket: `socket.handshake.address` é o endereço TCP, que atrás do
cloudflared é o do próprio túnel para todos. Decisão: `clientAddress(peer, headers)` usa o cabeçalho
`cf-connecting-ip` só quando o par TCP é de loopback ou de rede privada (127/8, `::1`, 10/8, 172.16/12,
192.168/16, `fc00::/7`, inclusive na forma `::ffff:`), o valor é texto único e tem até 64 caracteres; senão,
usa o endereço TCP. `X-Forwarded-For` não é usado: o Cloudflare acrescenta ao que o cliente mandou, então o
primeiro item é forjável, e o `CF-Connecting-IP` o Cloudflare sobrescreve. Cliente na própria rede pode forjar
o cabeçalho; aceito (a rede local é de confiança, e só afeta a conta de erros). Atrás de outro proxy sem esse
cabeçalho, todos contam como um endereço: dito no README.

**Emenda (2026-12-07, na execução da Tarefa 1, commit 56ed332).** A revisão mostrou que um nginx/Caddy local
conecta pelo loopback e repassa o `CF-Connecting-IP` forjado pelo visitante, e o limite nunca dispararia. A
decisão acima passou a valer só com `TRUST_CF_CONNECTING_IP=true` no `.env` (padrão `false`; no `.env.example`
e no README): `clientAddress(peer, headers, trustCf)`. O valor também precisa passar por `net.isIP`, e a chave da
conta de erros junta IPv6 pelo prefixo /64 (IPv4 mapeado vira IPv4), para a troca de endereço dentro de um /64
não renovar as tentativas. Os blocos de teste da Tarefa 1 abaixo mostram a assinatura antiga; os testes do
repositório são a versão em vigor.

---

### Tarefa 1: Contrato e API

**Files:**
- Modify: `packages/shared/src/domain/room.ts`, `packages/shared/src/api/routes.ts`, `packages/shared/src/socket/events.ts`
- Create: `apps/api/src/rooms/address.ts`, `apps/api/test/rooms.address.test.ts`
- Modify: `apps/api/src/rooms/registry.ts`, `apps/api/src/rooms/routes.ts`, `apps/api/src/rooms/socket.ts`
- Modify (o tipo obriga): `apps/web/src/mocks/fixtures.ts` (`hasPassword: false` nas duas salas), `apps/web/src/mocks/handlers.ts` (`hasPassword: false` na sala criada)
- Modify: `README.md` (parágrafo do túnel, linha 70)
- Test: `apps/api/test/rooms.routes.test.ts`, `apps/api/test/rooms.socket.test.ts`

**Interfaces:**
- Produces (shared): `export const RoomPassword = z.string().regex(/^\d{1,6}$/)`, em `domain/room.ts`, exportado
  pelo índice; `RoomSchema` ganha `hasPassword: z.boolean()`; `routes.createRoom.body` ganha
  `password: RoomPassword.optional()`; `RoomClientEvents['room:join']` ganha `password: RoomPassword.optional()`;
  o `code` de `room:error` ganha `'PASSWORD_REQUIRED' | 'PASSWORD_WRONG' | 'PASSWORD_LOCKED'`.
- Produces (API): `clientAddress(peer: string, headers: IncomingHttpHeaders): string`;
  `RoomRegistry.create(info: RoomInfo, password?: string): CreatedRoom`;
  `RoomRegistry.join(roomId, memberId, nickname, opts: JoinOptions): Welcome | JoinRefusal` com
  `JoinOptions = { ownerKey?: string; password?: string; address: string }` e
  `JoinRefusal = { code: 'ROOM_NOT_FOUND' | 'PASSWORD_REQUIRED' | 'PASSWORD_WRONG' } | { code: 'PASSWORD_LOCKED'; retryMs: number }`;
  `export const PASSWORD_MAX_FAILS = 5`, `export const PASSWORD_LOCK_MS = 5 * 60_000`.
- Mensagens do `room:error` (texto exato): `PASSWORD_REQUIRED` "Esta sala tem senha"; `PASSWORD_WRONG`
  "Senha errada"; `PASSWORD_LOCKED` `Muitas tentativas erradas. Tente de novo em ${Math.max(1, Math.ceil(retryMs / 60_000))} min.`

- [ ] **Step 1: Testes que falham**

Em `rooms.address.test.ts` (molde de import dos testes vizinhos):

```ts
describe('clientAddress', () => {
  it('par público ignora o cabeçalho', () => expect(clientAddress('203.0.113.9', { 'cf-connecting-ip': '1.2.3.4' })).toBe('203.0.113.9'));
  it('loopback usa o CF-Connecting-IP', () => expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': ' 1.2.3.4 ' })).toBe('1.2.3.4'));
  it('loopback IPv6 mapeado usa o cabeçalho', () => expect(clientAddress('::ffff:127.0.0.1', { 'cf-connecting-ip': '2001:db8::1' })).toBe('2001:db8::1'));
  it('rede privada usa o cabeçalho', () => expect(clientAddress('192.168.0.20', { 'cf-connecting-ip': '1.2.3.4' })).toBe('1.2.3.4'));
  it('172.32 não é privada', () => expect(clientAddress('172.32.0.1', { 'cf-connecting-ip': '1.2.3.4' })).toBe('172.32.0.1'));
  it('sem cabeçalho fica o par', () => expect(clientAddress('127.0.0.1', {})).toBe('127.0.0.1'));
  it('cabeçalho repetido ou longo é ignorado', () => {
    expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': ['1.2.3.4', '5.6.7.8'] as unknown as string })).toBe('127.0.0.1');
    expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': 'x'.repeat(65) })).toBe('127.0.0.1');
  });
  it('X-Forwarded-For não é usado', () => expect(clientAddress('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' })).toBe('127.0.0.1'));
});
```

Em `rooms.routes.test.ts`, com o `create` vizinho ganhando um `password` opcional no `payload`:

```ts
it('createRoom com senha: hasPassword, e a senha nunca sai nas respostas', async () => {
  open = await makeRoomsApp();
  const r = await create(open.moviePlayable, 'Fechada', '481516');
  expect(r.statusCode).toBe(200);
  expect(r.json()).toMatchObject({ hasPassword: true });
  expect(r.json()).not.toHaveProperty('password');
  const id = r.json().id;
  for (const body of [r.body, (await open.app.inject(`/api/v1/rooms/${id}`)).body, (await open.app.inject('/api/v1/rooms')).body]) {
    expect(body).not.toContain('481516');
    expect(body).toContain('"hasPassword":true');
  }
});
it('createRoom sem senha: hasPassword false', async () => { /* create sem senha → hasPassword === false */ });
it('createRoom: senha fora do formato → 400 e nenhuma sala', async () => {
  // para cada '12a', '1234567', '', ' 12', '١٢٣' (dígitos arábicos): statusCode 400 e app.rooms.list() vazio
});
it('a Atividade registra só que a sala tem senha', async () => {
  // cria com '481516'; lê a última activity no db: JSON.stringify da linha não contém '481516',
  // after.hasPassword === true, summary === `Sala "Fechada" criada com senha (${id})`
});
```

Em `rooms.socket.test.ts`, criando a sala com senha pelo `app.rooms.create(info, '007')` (ou pela rota, como o
`makeRoom` vizinho faz) e o cliente aceitando `extraHeaders` para o `cf-connecting-ip`:

```ts
it('sala com senha: ausente, errada e certa; welcome e erros não trazem a senha', async () => {
  // join sem password → room:error { code: 'PASSWORD_REQUIRED', message: 'Esta sala tem senha' }
  // join com '7' → { code: 'PASSWORD_WRONG', message: 'Senha errada' }
  // join com '007' → room:welcome; JSON.stringify(welcome) não contém '007"' nem 'password'; welcome.room.hasPassword === true
});
it('dono entra sem senha', async () => { /* join com o ownerKey do create, sem password → welcome, members[0].owner === true */ });
it('quem não entrou não age na sala com senha', async () => {
  // cliente recusado (PASSWORD_REQUIRED) emite room:chat e room:play → room:error INVALID cada;
  // um membro que entrou com a senha não recebe room:chat nem room:state
});
it('limite: 5 erros barram por 5 minutos, até com a senha certa', async () => {
  // 4 × '1' → PASSWORD_WRONG; 5º '1' → PASSWORD_LOCKED 'Muitas tentativas erradas. Tente de novo em 5 min.'
  // '007' em seguida → PASSWORD_LOCKED; ctx.clock.advance(PASSWORD_LOCK_MS - 60_001) → '007' → '... em 1 min.'
  // ctx.clock.advance(60_001) → '007' → room:welcome
});
it('limite é por endereço: outro CF-Connecting-IP entra durante a espera', async () => {
  // cliente A (cf-connecting-ip 203.0.113.1) chega ao PASSWORD_LOCKED; cliente B (203.0.113.2) com '007' → welcome;
  // cliente A2 (de novo 203.0.113.1, outra conexão) com '007' → PASSWORD_LOCKED
});
it('limite é por sala: erros numa sala não contam na outra', async () => {
  // 5 erros na sala X → LOCKED em X; na sala Y (senha '007'), mesmo endereço, '007' → welcome
});
it('senha ausente não conta como erro', async () => {
  // 10 × join sem password → PASSWORD_REQUIRED todas; depois '007' → welcome
});
it('acerto zera a conta do endereço', async () => {
  // 4 erros, acerto (welcome), sai (disconnect), mais 4 erros → ainda PASSWORD_WRONG no 4º
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run apps/api/test/rooms.address.test.ts apps/api/test/rooms.routes.test.ts apps/api/test/rooms.socket.test.ts`
Expected: FAIL — `clientAddress` não existe; os novos de rota e socket falham (sem `hasPassword`, sem senha);
os já existentes continuam verdes.

- [ ] **Step 3: Implementar**

- `room.ts`/`routes.ts`/`events.ts`: os campos e códigos das Interfaces.
- `address.ts`: `clientAddress` pela regra da seção "Endereço de origem" (comentário de uma linha com o porquê).
- `registry.ts`: `RoomRec` ganha `password: string | null` (fora de `info`, para o `view()` não carregar) e
  `fails: Map<string, { count: number; until: number }>`; `view()` devolve `hasPassword: rec.password !== null`.
  `join()` confere, antes do `leave`, nesta ordem: sala inexistente → `ROOM_NOT_FOUND`; dono por `sameKey` →
  segue; com senha: espera vigente (`until > now`) → `PASSWORD_LOCKED` com `retryMs = until - now`; espera
  vencida → apaga a entrada; sem `password` → `PASSWORD_REQUIRED`; errada → `count++`, ao chegar a
  `PASSWORD_MAX_FAILS` grava `until = now + PASSWORD_LOCK_MS`, zera `count` e devolve `PASSWORD_LOCKED`
  (`retryMs = PASSWORD_LOCK_MS`), senão `PASSWORD_WRONG`; certa → apaga a entrada do endereço.
- `socket.ts`: `const address = clientAddress(socket.handshake.address, socket.handshake.headers)` uma vez por
  conexão; `room:join` repassa `{ ownerKey, password, address }`; recusa com `code` vira `fail(code)` (o de
  espera com a mensagem dos minutos); o tipo `ErrorCode` e `MESSAGES` ganham os três códigos.
- `routes.ts`: `registry.create({...}, req.body.password)`; summary
  `` `Sala "${room.name}" criada${room.hasPassword ? ' com senha' : ''} (${room.id})` ``.
- Mocks: `hasPassword: false` nas duas salas de `fixtures.ts` e na sala de `createRoom` em `handlers.ts`.
- `README.md`, ao fim do parágrafo da linha 70 (o que começa com "The terminal prints the addresses"),
  acrescente: "Rooms can have a numeric password. Behind a Cloudflare tunnel, wrong-password attempts are
  counted per visitor using the `CF-Connecting-IP` header (trusted only from loopback or private addresses);
  behind another proxy, all visitors count as one address."

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run apps/api/test/rooms.address.test.ts apps/api/test/rooms.routes.test.ts apps/api/test/rooms.socket.test.ts`
Expected: PASS, todos.
Run: `npm run check`
Expected: sai 0 (linha de base em 70bcffb: 547 testes passando).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src apps/api/src/rooms apps/api/test apps/web/src/mocks README.md
git commit -m "feat(salas): senha opcional na API, conferida no room:join com limite de tentativas por endereço"
```

### Tarefa 2: Senha no navegador, na sincronia e no simulado

**Files:**
- Create: `apps/web/src/lib/sala/password.ts`, `apps/web/src/lib/sala/password.test.ts`
- Create: `apps/web/src/lib/sala/owner.test.ts`
- Create: `apps/web/src/mocks/room-passwords.ts`
- Modify: `apps/web/src/lib/sala/owner.ts`, `apps/web/src/lib/sync/room-sync.ts`, `apps/web/src/lib/sala/sync-stub.ts`
- Modify: `apps/web/src/mocks/fixtures.ts`, `apps/web/src/mocks/handlers.ts`, `apps/web/src/mocks/fixtures.test.ts` (2 → 3 salas)
- Test: `apps/web/src/lib/sync/room-sync.test.ts`, `apps/web/src/lib/sala/sync-stub.test.ts`, `apps/web/src/mocks/handlers.test.ts`

**Interfaces:**
- Consumes: `RoomPassword` e `hasPassword` da Tarefa 1; as mensagens exatas do `room:error` da Tarefa 1.
- Produces: `readPasswordFragment(hash: string): string | null` e
  `shareLink(origin: string, roomId: string, password?: string): string` em `password.ts`;
  `savePassword(roomId: string, password: string, keep: 'browser' | 'tab'): void`,
  `passwordOf(roomId: string): string | undefined`, `forgetPassword(roomId: string): void` em `owner.ts`
  (prefixo `friend-cine:senha:`; `browser` → `localStorage`, `tab` → `sessionStorage`, sempre também na
  memória; `passwordOf` lê local, depois sessão, depois memória; `forget` apaga dos três);
  `createRoomSync` (real e simulado) aceita `password?: string`;
  `mockRoomPasswords: Map<string, string>` em `mocks/room-passwords.ts`, com `['sala-trancada', '2468']`.

- [ ] **Step 1: Testes que falham**

```ts
// password.test.ts
it('lê a senha do fragmento', () => {
  expect(readPasswordFragment('#senha=123456')).toBe('123456');
  expect(readPasswordFragment('#senha=007')).toBe('007');
  expect(readPasswordFragment('#x=1&senha=12')).toBe('12');
});
it('fragmento ausente ou fora do formato é ignorado', () => {
  for (const h of ['', '#', '#senha=', '#senha=abc', '#senha=1234567', '#outra=12']) expect(readPasswordFragment(h)).toBeNull();
});
it('link com e sem a senha', () => {
  expect(shareLink('https://cine.exemplo', 'ab12cd34', '007')).toBe('https://cine.exemplo/sala/ab12cd34#senha=007');
  expect(shareLink('https://cine.exemplo', 'ab12cd34')).toBe('https://cine.exemplo/sala/ab12cd34');
});

// owner.test.ts (sem localStorage no ambiente de teste: vale a memória)
it('guarda, lê e esquece a senha', () => {
  savePassword('s1', '42', 'tab');
  expect(passwordOf('s1')).toBe('42');
  forgetPassword('s1');
  expect(passwordOf('s1')).toBeUndefined();
});

// room-sync.test.ts, no molde do teste da linha 105
it('room:join leva a senha quando há', () => { /* createRoomSync({..., password: '007'}) → emit('room:join', { roomId: 'r1', nickname: 'Ana', password: '007' }) */ });
// o teste da linha 105 continua provando que sem senha o payload não tem a chave

// sync-stub.test.ts
it('sala trancada do simulado pede a senha e confere', () => {
  // roomId 'sala-trancada' sem password → error { code: 'PASSWORD_REQUIRED', message: 'Esta sala tem senha' }
  // com '1111' → { code: 'PASSWORD_WRONG', message: 'Senha errada' }; com '2468' → error null; com ownerKey e sem senha → null
});

// handlers.test.ts
it('createRoom com senha no simulado', async () => {
  // createRoom { name, playableId: 1, password: '55' } → hasPassword true, sem 'password' na resposta,
  // mockRoomPasswords.get(id) === '55'; closeRoom apaga do mapa
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run apps/web/src/lib/sala apps/web/src/lib/sync/room-sync.test.ts apps/web/src/mocks`
Expected: FAIL nos novos (módulos e funções ausentes); `fixtures.test.ts` falha só depois que a sala nova
entrar (o teste muda para 3 no mesmo passo).

- [ ] **Step 3: Implementar**

- `password.ts`: `readPasswordFragment` usa `new URLSearchParams(hash.slice(1)).get('senha')` validado por
  `RoomPassword.safeParse`; `shareLink` codifica o id com `encodeURIComponent`.
- `owner.ts`: as três funções, no estilo de `saveOwnerKey` (try/catch, memória de reserva).
- `room-sync.ts`: `join()` envia `...(password && { password })`.
- `sync-stub.ts`: ao criar, se `mockRoomPasswords.get(roomId)` existe, não há `ownerKey` e a senha difere,
  `error` nasce com o código e a mensagem exatos da Tarefa 1; o comentário do topo diz o roteiro.
- `fixtures.ts`: terceira sala `{ id: 'sala-trancada', name: 'Só convidados', playableId: pidOf(1), titleName: 'Rua das Acácias (SIMULADO)', episodeLabel: null, posterUrl: \`${IMAGES_PREFIX}/poster-01.jpg\`, memberCount: 2, hasPassword: true }`.
- `handlers.ts`: `createRoom` grava a senha no mapa e devolve `hasPassword: !!password`, sem a senha na
  sala nem no `log`; `closeRoom` apaga do mapa.

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run apps/web/src/lib/sala apps/web/src/lib/sync/room-sync.test.ts apps/web/src/mocks`
Expected: PASS.
Run: `npm run check`
Expected: sai 0.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/sala apps/web/src/lib/sync apps/web/src/mocks
git commit -m "feat(web): senha da sala no navegador, no room:join e na sala trancada do simulado"
```

### Tarefa 3: Telas — criar, entrar, compartilhar e cadeado

**Files:**
- Modify: `apps/web/src/lib/titulo/WatchTogether.svelte`
- Modify: `apps/web/src/routes/sala/[id]/+page.svelte`
- Modify: `apps/web/src/lib/sala/RoomHeader.svelte`
- Create: `apps/web/src/lib/sala/ShareDialog.svelte`
- Modify: `apps/web/src/lib/ui/Icon.svelte` (ícone `lock`: `'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13v-9Z'`)
- Modify: `apps/web/src/routes/salas/+page.svelte`, `apps/web/src/lib/catalogo/RoomsRow.svelte`
- Modify: `docs/features/web-telas.md` (requisitos da Sala, linha 116: "copiar link" vira "compartilhar o link, com ou sem a senha"; e um item para a senha), `CHANGELOG.md` (item em "Adicionado")

**Interfaces:**
- Consumes: Tarefa 2 inteira (`readPasswordFragment`, `shareLink`, `savePassword`, `passwordOf`,
  `forgetPassword`, `password` no `createRoomSync`); `RoomPassword` e `hasPassword` da Tarefa 1.
- Produces: `RoomHeader` ganha as props `roomId: string` e `password?: string`;
  `ShareDialog` com `{ open: boolean; roomId: string; name: string; password?: string; onclose: () => void }`.

- [ ] **Step 1: Criar a sala com senha (`WatchTogether.svelte`)**

Campo depois do nome: rótulo "Senha (opcional)", `id="wt-pass"`, `inputmode="numeric"`, `maxlength="6"`,
`autocomplete="off"`, dica sempre visível "Só números, até 6. Vazia, a sala fica aberta." (ligada por
`aria-describedby`). Ao abrir, zera. Ao enviar, senha não vazia que falha `RoomPassword` → erro
"A senha tem só números, de 1 a 6." no campo, sem chamar a API; válida vai em `body.password` e, criada a
sala, `savePassword(id, senha, 'browser')` ao lado do `saveOwnerKey`.

- [ ] **Step 2: Entrar (`sala/[id]/+page.svelte`)**

- No `load(id)`, antes do `getRoom`: `readPasswordFragment(location.hash)`; válida →
  `savePassword(id, senha, 'tab')`; se `location.hash` tem `senha=` (válida ou não), tira o fragmento com
  `replaceState(location.pathname + location.search, page.state)` de `$app/navigation`/`$app/state` (desvio
  declarado do `history.replaceState` do desenho: o SvelteKit avisa contra o nativo; o efeito é o mesmo).
- Estado `askPassword = $state<string | null>(null)` (texto do aviso; `''` = pedir sem aviso). Sala carregada
  com `hasPassword`, sem `ownerKeyOf(id)` e sem `passwordOf(id)` → `askPassword = ''`. `load` zera para `null`.
- `onready` passa `password: passwordOf(room.id)` ao `createRoomSync`.
- No efeito do `syncError`: `PASSWORD_REQUIRED`, `PASSWORD_WRONG` ou `PASSWORD_LOCKED` → `forgetPassword`,
  `askPassword = syncError.message`, `sync = null` e `syncError = null` (a faixa de erro não aparece).
- Com `askPassword !== null`, no lugar da sala: título "Esta sala tem senha", o nome da sala, formulário com
  rótulo "Senha", `inputmode="numeric"`, `maxlength="6"`, `autocomplete="off"`, autofoco, o aviso em
  `role="alert"` quando não vazio, botão "Entrar" e link "Ver salas abertas" (`/salas`). Enviar: fora do
  formato → aviso "A senha tem só números, de 1 a 6."; válida → `savePassword(id, senha, 'tab')` e
  `askPassword = null` (o player monta, e o `onready` entra com a senha). Estilo do diálogo de nome
  (`WatchTogether`), em `section.page-top.page-x`.
- `RoomHeader` recebe `roomId={room.id}` e `password={passwordOf(room.id)}` (lido de novo quando a sincronia
  entra: guarde num `$state` atualizado no `onready`).

- [ ] **Step 3: Compartilhar (`ShareDialog.svelte` e `RoomHeader.svelte`)**

- `RoomHeader`: o botão "Copiar link" vira "Compartilhar", que abre a `ShareDialog`; sai o `copy()` e o toast
  dele vai para a janela.
- `ShareDialog`: `<dialog>` modal no padrão do diálogo de encerrar da sala (`data-nav-layer`, `nav:close`,
  `oncancel`, foco volta a quem abriu). Título "Compartilhar a sala"; campo só leitura "Link" com
  `shareLink(location.origin, roomId, comSenha ? password : undefined)`; caixa "Enviar com a senha", marcada
  a cada abertura, só quando há `password`; desmarcada, a dica "Quem receber vai digitar a senha.". Botões
  "Copiar" (área de transferência; status "Link copiado" ou "Não foi possível copiar o link", em
  `role="status"`), "Compartilhar" só se `navigator.share` existe (`{ title: name, url: link }`; `AbortError`
  não mostra nada) e "Fechar".

- [ ] **Step 4: Cadeado nas listas**

Em `/salas` e no `RoomsRow`, ao lado do nome da sala com `hasPassword`: `<Icon name="lock" size={16} />` e
`<span class="visually-hidden">, com senha</span>`.

- [ ] **Step 5: Documentação**

`docs/features/web-telas.md` como em **Files:**; `CHANGELOG.md`, em "Adicionado": "Sala com senha opcional
(só números, até 6): a senha é conferida ao entrar, com limite de 5 erros por endereço e 5 minutos de espera;
o dono entra sem digitar; a janela "Compartilhar" manda o link com ou sem a senha (no fragmento `#senha=`,
que não chega ao servidor); salas com senha aparecem com cadeado."

- [ ] **Step 6: Verificar**

Run: `npm run check`
Expected: sai 0, sem aviso novo do `svelte-check`.
No simulado (launch `web-mock`, porta 5174), conferido por quem coordena depois da revisão: criar sala com
senha → a sala abre direto (dono); "Compartilhar" com e sem a caixa muda o link; `/sala/sala-trancada` pede a
senha, `1111` mostra "Senha errada", `2468` entra; `/sala/sala-trancada#senha=2468` entra direto e a barra
fica sem o fragmento; `#senha=abc` pede a senha e também some da barra; cadeado em `/salas` e na tela inicial;
celular (375 px) sem estouro.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src docs/features/web-telas.md CHANGELOG.md
git commit -m "feat(web): senha na criação da sala, pedido de senha, janela de compartilhar e cadeado nas listas"
```
