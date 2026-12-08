# Contrato do link assinado (versão 1)

Formato do token que o servidor de mídia (`apps/media`) confere. Quem assina é a API; este documento
é para quem escrever o assinador (em TypeScript, na frente da API) e precisa produzir tokens que o Go
aceite. A referência executável é `internal/assinatura` e os vetores ficam em `vetores.json`, nesta pasta.

## URL

```
/s/<token>/<caminho relativo a MEDIA_DIR>
```

- `s` é um segmento literal fixo.
- O token fica no caminho, não na query: as playlists HLS apontam os pedaços por caminho relativo, então
  todos herdam o token da playlist sem reescrever nada. Um link serve o filme inteiro.
- Exemplo: `/s/eyJ2Ijox...fQ.LNSW0Y...PQQ/12/hls/master.m3u8`.

## Token

```
token = base64url(carga_json) + "." + base64url(HMAC-SHA256(segredo, carga_json))
```

| Regra | Valor |
|---|---|
| Base64 | base64url (`-` e `_`), **sem** `=` de preenchimento, nas duas partes. Bits de sobra no último caractere precisam ser zero (codificação canônica). |
| O que o HMAC assina | os bytes UTF-8 do JSON da carga, exatamente os que vão na parte 1. O servidor nunca reserializa: confere a assinatura sobre os bytes que chegaram. |
| Tamanho da assinatura | 32 bytes (43 caracteres). |
| Tamanho máximo do token | 1024 bytes; acima disso recusa sem decodificar. |
| Caracteres aceitos | `A-Z a-z 0-9 - _ .`; qualquer outro (inclusive quebra de linha) recusa. |

## Carga

JSON compacto, campos nesta ordem: `v, k, e, p, s, m` (`s` omitido quando vazio). O servidor não exige a
ordem, mas os vetores e o `Emitir` do Go usam essa, e só com ela o assinador reproduz os tokens dos vetores.

| Campo | Tipo | Obrigatório | Significado |
|---|---|---|---|
| `v` | inteiro | sim | versão do formato; só `1` é aceita |
| `k` | texto | sim | id da chave que assinou (`[A-Za-z0-9_-]{1,32}`) |
| `e` | inteiro | sim | validade, segundos Unix; vale enquanto `agora < e` |
| `p` | texto não vazio | sim | prefixo autorizado, por exemplo `12/` para o playable 12 |
| `s` | texto | não | id de sessão, para revogar e medir bytes por sessão |
| `m` | texto | sim | modo: `r` (leitura). `w` fica reservado para envios e é recusado nesta versão |

Leitura estrita: só os nomes exatos `v, k, e, p, s, m` (`"V"` não vale), cada um no máximo uma vez
(chave repetida recusa em vez de valer a última). Campo desconhecido, campo faltando, `null` (inclusive
`"s":null`: omita o campo), tipo errado (`"v":"1"`, `"e":1.5`) ou qualquer coisa depois do objeto: recusa
com motivo `formato`.

Em TypeScript, com os campos inseridos nessa ordem:

```ts
const carga = JSON.stringify(s ? { v: 1, k, e, p, s, m: "r" } : { v: 1, k, e, p, m: "r" });
const bytes = Buffer.from(carga, "utf8");
const assinatura = createHmac("sha256", segredo).update(bytes).digest();
const token = `${bytes.toString("base64url")}.${assinatura.toString("base64url")}`;
```

`Buffer.toString("base64url")` já sai sem `=`. O `Emitir` do Go não escapa `<`, `>` e `&`, como o
`JSON.stringify`; os vetores usam só ASCII, onde os dois produzem os mesmos bytes.

## Prefixo

`p` cobre o caminho pedido quando:

- `caminho == p`, ou
- `p` termina em `/` e `caminho` começa com `p`.

Então `12/` cobre `12/hls/master.m3u8`; `12` cobre só `12` e **não** cobre `123/x` nem `12/x`; e
`12/poster.jpg` cobre só esse arquivo. O servidor valida o caminho (sem `..`, `.`, segmento vazio,
`\`, `:`, NUL) **antes** do prefixo, senão `12/../13/x` passaria pelo prefixo `12/`.

## Conferência e motivos

Ordem: tamanho e caracteres; divisão no `.`; decodificação; HMAC em tempo constante contra a chave atual
e, se não bater, contra a anterior. **Só depois de a assinatura bater o JSON é lido**: o `k` diz qual chave
o assinador pretendeu usar e precisa ser o id da chave que de fato bateu (se atual e anterior tiverem o
mesmo segredo, vale o `k` de qualquer das duas). Depois, na ordem do código: campos (`formato`), versão,
chave, modo e, só então, validade, prefixo e revogação.

| Motivo | Quando |
|---|---|
| `formato` | token vazio, longo demais, caractere inválido, sem `.`, base64 inválido ou não canônico, assinatura sem 32 bytes, JSON inválido ou com campos faltando/desconhecidos/de tipo errado, `p` vazio |
| `versao` | `v` diferente de 1 |
| `chave` | assinatura bateu com uma chave, mas `k` diz outro id |
| `assinatura` | não bate com a atual nem com a anterior (inclusive token de chave que já saiu) |
| `vencido` | `agora >= e` |
| `prefixo` | `p` não cobre o caminho |
| `modo` | `m` diferente de `r` |
| `revogado` | a sessão `s` foi revogada até depois de `agora` |

Os motivos aparecem **só nas métricas** do servidor (`recusas` por motivo). A resposta de qualquer recusa
é sempre a mesma: `403` com corpo `proibido\n`, sem dizer qual checagem falhou. Token e segredo nunca vão
para log, métrica ou corpo de erro.

## Duas chaves

O servidor guarda a chave atual e, opcionalmente, a anterior (`PUT /controle/chaves`). Tokens das duas
valem; isso deixa a API trocar o segredo sem derrubar quem está assistindo:

1. a API passa a assinar com a chave nova e envia `{atual: nova, anterior: velha}`;
2. quando todos os tokens da velha vencerem (a validade mais longa emitida), envia `{atual: nova, anterior: null}`
   ou já a próxima troca.

Depois de duas trocas, o token da primeira chave recusa (motivo `assinatura`), mesmo que já estivesse no
cache de tokens conferidos: toda troca esvazia esse cache. Segredo com no mínimo 32 bytes; ids distintos
por chave (reusar um id com segredo novo funciona, mas confunde as métricas).

## Revogação

`POST /controle/revogar {"sessao","ate"}` recusa todo token com aquele `s` enquanto `agora < ate`. Use como
`ate` a maior validade já emitida para a sessão. É checada a cada pedido, inclusive para tokens já no cache.

## Validade arredondada para a hora cheia

Quem assina arredonda `e` **para cima, até a hora cheia** (mais uma margem, se quiser garantir uma
duração mínima). Assim a mesma sala gera o mesmo token, portanto a mesma URL, durante a hora inteira, e o
navegador e o servidor reaproveitam seus caches. Exemplo: emitido às 12:20 com duração mínima de 1 h,
`e` = 14:00.

```ts
const HORA = 3600;
const e = Math.ceil((agora + duracaoMinima) / HORA) * HORA;
```

## Vetores (`vetores.json`)

```json
{"vetores":[{"descricao","chaves":[{"id","segredo"}],"carga_json","assinado_com","token",
             "caminho","agora","revogar":{"sessao","ate"},"esperado"}]}
```

- `chaves[0]` é a atual, `chaves[1]` (se houver) a anterior. Segredo em texto, bytes UTF-8, todos
  fictícios e só de teste.
- `assinado_com`: id da chave (em `chaves`) cujo segredo assinou os bytes de `carga_json`. Vazio quando o
  token foi adulterado ou montado à mão e não se reproduz (descrito em `descricao`).
- `revogar`: opcional; aplicar antes de conferir.
- `esperado`: nome do motivo (`ok`, `formato`, ...).

Como o assinador em TypeScript usa os vetores:

1. Para todo vetor com `assinado_com`: `base64url(carga_json) + "." + base64url(HMAC(segredo, carga_json))`
   tem de ser igual a `token`.
2. Para os vetores `ok` (e os outros cuja `carga_json` tem só os campos do contrato na ordem): montar a
   carga pelos campos com o código de produção, serializar e assinar, e conferir que sai o mesmo `token`.
3. Se um dia houver conferidor fora do Go, conferir que cada vetor dá o `esperado`.

Os vetores são gerados pelo teste do Go a partir de casos escritos à mão (o `esperado` é declarado, não
calculado) e conferidos pelo `TestVetores`:

```
cd apps/media
go test ./internal/assinatura/ -run TestVetores -gerar-vetores   # regrava e confere
go test ./internal/assinatura/ -run TestVetores                  # só confere
```

Mudança de formato muda `v`; vetores de uma versão nunca são editados para outra.
