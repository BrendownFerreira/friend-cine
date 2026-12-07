# Idioma das faixas, legenda enviada e refazer miniaturas

Desenho de 2026-12-07. Caminho escolhido pelo dono: "A" (tabelas que já existem).

## Intenção

O catálogo deve se comportar "como um streaming" para os amigos do dono: o player abre no áudio e na
legenda certos sem ninguém mexer, os nomes das faixas no menu são legíveis e uma legenda que faltava
pode ser enviada pelo editor do título. O desenho original (`2026-12-05-friend-cine-3-design.md`,
linha 33) tinha deixado legenda avulsa para depois. Esta é a fase dela.

Decisões do dono (formulários de 2026-12-07):

| Pergunta | Resposta |
|---|---|
| Ao dar play sem mexer | "Padrão manda, idioma de reserva": vale a faixa marcada como Padrão; sem nenhuma marcada, o player procura português e prefere o áudio original |
| Região no idioma | Sim: `pt-BR` ≠ `pt-PT`, `es-419` ≠ `es-ES`, lista curta mais "Outro" |
| Legenda enviada × troca da original | Passa para a nova original |
| Gravar nome/idioma dentro do arquivo | Agora não; só no banco. Entra no backlog (abaixo) |
| Legenda avulsa vai para qual arquivo | Escolhido no envio, com a original pré-marcada; o campo só aparece se houver arquivo próprio |
| Rótulo × idioma | Preenche só se o rótulo estiver vazio; no envio, o rótulo acompanha o idioma até ser editado |
| Como sobe o arquivo | Rota própria, envio simples (sem tus), limite de 2 MB |
| Forçada × Padrão no player | "Padrão vence a forçada": o player liga a legenda `DEFAULT=YES` do master, igual ao Chromecast |
| Marca de padrão do MKV | Áudio segue o arquivo (Padrão e "original" = faixa marcada no arquivo); legenda marcada no arquivo deixa de virar Padrão, só o dono marca. Vale para análises novas |
| Para que serve "Refazer miniaturas e prévia" | Consertar o que falhou ou sumiu (ou um gerador melhorado); gera do mesmo jeito, com `?v=` nas URLs contra cache |

## Como está hoje (conferido no código em 2026-12-07)

- `language` é gravado com 3 letras por `normalizeLanguage` (`packages/shared/src/rules/language.ts`):
  `pt-BR`, `pob` e `pt` viram `por`. A região se perde. Na base de integração
  (`data/integracao/friend-cine.db`, leitura) as 3 legendas são `por`, `por`, `eng`, com rótulos
  "FORÇADA PT-BR", "COMPLETA PT-BR" e "INGLÊS (SDH)".
- Só `label`, `enabled`, `isDefault` (e `forced` na legenda) são editáveis
  (`updateAudioTrack` e `updateSubtitleTrack` em `apps/api/src/media/service.ts`).
- O player não usa o idioma. O áudio inicial é o `DEFAULT=YES` do master, que `buildMaster`
  (`apps/api/src/media/hls.ts`) dá à faixa Padrão, senão à original, senão à primeira. A legenda
  inicial sai de `initialSubtitle` (`apps/web/src/lib/player/subtitle-default.ts`): a forçada, senão a
  `DEFAULT=YES`, senão nenhuma. O Chromecast lê o mesmo master.
- Cada legenda pertence a uma fonte (`subtitle_tracks.source_id`, `stream_index` obrigatório), e o
  master é por fonte (original ou arquivo próprio).
- O probe apaga e recria todas as faixas da fonte (`probe.ts` linhas 173-174, `deleteMany` por
  `sourceId`).
- Trocar a original (`replaceOriginal` em `apps/api/src/uploads/tus.ts`) apaga a fonte velha (as
  faixas vão em cascata), insere a nova e remove `media/<playable>/<fonteVelha>`. O índice único
  `sources_one_original` impede inserir a nova antes de apagar a velha.
- Apagar arquivo próprio (`deleteSource` em `apps/api/src/catalog/delete.ts`) remove
  `media/<playable>/<fonte>`. Apagar título ou playable remove `media/<playable>` inteiro.
- Miniaturas e prévia são os jobs `thumbnails` (também gera `poster.jpg`) e `preview` por fonte,
  enfileirados em `prepareSource`.

## Objetivos

1. **Idioma editável** em cada faixa de áudio e legenda, com lista legível ("Português (Brasil)",
   "Inglês") e "Outro" para digitar um código. Alimenta `LANGUAGE=` no master, o nome que aparece no
   player quando não há rótulo e a regra de reserva.
2. **Regra de reserva no master**: sem Padrão marcado, o servidor escolhe o `DEFAULT=YES` pelo idioma.
3. **Enviar legenda `.srt`/`.vtt`** para uma fonte do playable, com idioma e rótulo; vira
   `SubtitleTrack` e aparece no player. Pode ser apagada; as embutidas não.
4. **"Refazer miniaturas e prévia"** por fonte.

## Não-objetivos

- Gravar nome ou idioma dentro do arquivo de vídeo (backlog).
- Legenda de imagem (PGS, VobSub) ou outros formatos (`.ass`, `.ssa`, `.sub`).
- Ajustar a sincronia da legenda enviada (atraso/adiantamento).
- Preferência de idioma por amigo ou pelo navegador.
- Enviar faixa de áudio avulsa.

## Antiobjetivos

- Perder uma legenda enviada sem o dono pedir: o probe, o "tentar de novo" e a troca da original não
  podem apagá-la.
- Sobrescrever um rótulo escrito pelo dono ao corrigir o idioma.
- Mexer nos arquivos originais do dono (hard links em `DATA_DIR/originals`).
- Aceitar um arquivo que quebre o master ou o player (texto não-legenda, binário, VTT malformado).

## Abordagens

| | Como | Troca | |
|---|---|---|---|
| **A** | Legenda enviada é linha de `subtitle_tracks` com `stream_index` nulo; regra de reserva em `buildMaster` | Reaproveita editar, ligar, padrão e master; exige cuidar do probe e da troca da original | **escolhida** |
| B | Tabela separada para legendas enviadas | Não toca na extração, mas duplica editar, padrão e master; "uma padrão por arquivo" em duas tabelas | descartada |
| C | Como A, regra de reserva no player web | Menos no servidor, mas o Chromecast não segue a regra | descartada |

## O desenho

### Dados

- **Migração `0003_legendas_enviadas`** (SQLite e MariaDB, escrita à mão; schema em
  `apps/api/prisma/schema.prisma` e o derivado SQLite): `subtitle_tracks.stream_index` passa a aceitar
  nulo. Nulo = legenda enviada. Nenhuma coluna nova: `format` recebe `"webvtt"` (o que guardamos) e
  `supported = 1`, `state = 'ready'`, `vtt_path` preenchido na criação.
- `SubtitleTrackSchema.streamIndex` fica `nullable`. A tela decide "enviada" por `streamIndex === null`.
- **Idioma**: `language` continua texto. Aceita o que já existe (3 letras, `und`) e códigos com região.
  - Novo `LanguageCodeSchema` em `packages/shared/src/rules/language.ts`: base de 2 ou 3 letras
    minúsculas, mais região opcional de 2 letras maiúsculas ou 3 dígitos (`pt-BR`, `es-419`),
    canonizado com `Intl.getCanonicalLocales` (`pt-br` → `pt-BR`). Código inválido é 400.
  - Lista curta compartilhada (`COMMON_LANGUAGES`): `pt-BR`, `pt-PT`, `en`, `es-419`, `es-ES`, `fr`,
    `it`, `de`, `ja`, `ko`, `zh`, `ru`. Nome na tela por `languageName` (já usa `Intl.DisplayNames`):
    `es-419` → "Espanhol (América Latina)".
  - Probe: `pob` passa a virar `pt-BR` (o resto como hoje). Faixas já gravadas não são migradas.
- **Probe e Padrão da legenda**: `isDefault` da legenda passa a nascer `0` (hoje copia
  `disposition.default`, `probe.ts` ~linha 153). `forced` continua vindo do arquivo. Áudio sem mudança
  (`isDefault = isOriginal`, original = faixa com `disposition.default`, senão a primeira).

### Arquivos da legenda enviada

- Ficam no nível do playable, fora da pasta da fonte: `media/<playable>/legendas/<nome>.vtt` e
  `<nome>.m3u8`, com `<nome>` aleatório (não o id, porque a troca da original recria as linhas).
  Assim a troca da original, que apaga `media/<playable>/<fonteVelha>`, não leva os arquivos junto.
- `.m3u8` gerado por `subtitlePlaylist` com a duração do fim da última fala do VTT, para não depender
  da fonte (que muda na troca). *Chamada minha; o construtor confere no hls.js que uma playlist mais
  curta que o vídeo segue mostrando a legenda até o fim.*

### API

| Rota | O quê |
|---|---|
| `PATCH /api/v1/audio-tracks/:id` | aceita `language` (`LanguageCodeSchema`) |
| `PATCH /api/v1/subtitle-tracks/:id` | aceita `language` |
| `POST /api/v1/sources/:id/subtitles` | corpo JSON `{ filename, language, label, content }`; responde `SubtitleTrack` |
| `DELETE /api/v1/subtitle-tracks/:id` | só legenda enviada (409 nas embutidas); apaga linha e arquivos |
| `POST /api/v1/sources/:id/refresh-thumbnails` | re-enfileira `thumbnails` e `preview` da fonte |

**Envio (`addSubtitle` em `service.ts`).**
- JSON em vez de multipart: o projeto não tem `@fastify/multipart` e um texto de 2 MB não pede envio
  em pedaços. O navegador decodifica o arquivo: UTF-8 estrito (`TextDecoder('utf-8', { fatal: true })`)
  e, se falhar, `windows-1252` (legenda brasileira antiga costuma vir assim). BOM removido.
- `bodyLimit` da rota: 3 MB (o texto de até 2 MB, com folga para o escape do JSON). `content` com
  `max` no Zod. `filename` só decide o formato pela extensão (`.srt` ou `.vtt`) e entra no resumo da
  atividade; nunca vira caminho.
- Conversão SRT → WebVTT no servidor (função pura em `apps/api/src/media/`, com teste): normaliza
  quebras de linha, troca `,` por `.` nos tempos, descarta numeração, ignora blocos sem tempo válido.
  VTT enviado é validado (cabeçalho `WEBVTT`, ao menos uma fala com tempo válido) e regravado limpo.
  Nenhuma fala válida = 400 "O arquivo não tem falas de legenda reconhecíveis".
- Rótulo vazio vira nulo (`cleanLabel`, como hoje). A legenda nasce ligada, sem Padrão e sem Forçada.
- Na transação: trava o playable (`lockPlayable`), relê a fonte (404 se sumiu), grava a linha e a
  atividade (`subtitle_track`, ação `upload`). Arquivos escritos antes; se a transação falhar, são
  removidos.

**Refazer miniaturas e prévia (`refreshThumbnails`).** 409 se a fonte ainda não foi analisada (sem
`width`) ou se já há job `thumbnails`/`preview` ativo para ela. Enfileira os dois com
`PRIORITY.manual`, grava atividade e devolve os jobs. Os handlers já sobrescrevem os arquivos.

Cache: imagens e `.mp4` saem com `max-age=86400` (`plugin.ts:44`) e mantêm o nome ao refazer. As URLs
de `thumbsUrl`, `previewUrl` e do pôster de reserva ganham `?v=<updatedAt da fonte em ms>`, e
`thumbsVtt` grava as referências dos sprites com o mesmo `?v=`. O construtor confere que
`parseThumbsVtt` e os outros leitores do pôster (listagens do catálogo) aceitam a query.

### Pontos que tocam linhas de `subtitle_tracks` (lista fechada, cada um classificado)

| Ponto | Com a legenda enviada |
|---|---|
| Probe, `deleteMany`/`createMany` (`probe.ts`) | **muda**: `deleteMany` só onde `streamIndex` não é nulo |
| `prepareSource`, enfileira `subtitle` | **muda**: só `streamIndex` não nulo (senão tentaria extrair do vídeo) |
| `subtitleHandler`, retry de job | segue: só existe job para as extraídas |
| `cancelSourceJobs` | segue: nenhum job para cancelar |
| `getPlayable` (ordem) | **muda**: enviadas depois das extraídas (`streamIndex` nulo por último, depois `id`) |
| `master()` (ordem e filtro) | **muda**: mesma ordem; o filtro `ready` e `vttPath` já serve |
| `updateSubtitleTrack` | segue, mais `language` |
| `replaceOriginal` (`tus.ts`) | **muda**: lê as enviadas da velha antes do `delete`, recria na nova (mesmos campos e `vtt_path`) depois do `insertSource`, na mesma transação |
| `deleteSource` (arquivo próprio) | **muda**: lê os `vtt_path` das enviadas da fonte antes de apagar e inclui os arquivos (`.vtt` e `.m3u8`) na remoção |
| Apagar título/playable | segue: `media/<playable>` sai inteiro |
| Atividade (`sLang`, resumos) | segue |
| Cópia SQLite ↔ MariaDB (`apps/api/src/db/copiar.ts`) | segue (cópia genérica); o teste de cópia ganha uma legenda com `stream_index` nulo |

### Regra de reserva em `buildMaster`

`MasterAudio` e `MasterSubtitle` passam a levar `language`, que já levam. "Português" = base `pt` ou
`por`, preferindo `pt-BR`, depois `pt`/`por`, depois `pt-PT`.

- **Áudio**: sem mudança (Padrão, senão original, senão a primeira). Já é "prefere o original".
- **Legenda** (só quando nenhuma legenda tem `is_default`):
  - áudio inicial não é português → `DEFAULT=YES` na primeira legenda portuguesa não forçada; se não
    houver, na forçada portuguesa;
  - áudio inicial é português → `DEFAULT=YES` só na forçada portuguesa, se houver (falas em outra
    língua); nenhuma completa.
- `AUTOSELECT` segue o `DEFAULT`, como hoje.

- Idioma `und` no áudio inicial conta como português para esta regra (não liga legenda completa por
  cima de uma dublagem sem etiqueta). *Chamada minha.*

**Player web**: `initialSubtitle` passa a devolver só a faixa `default` (Padrão vence a forçada, decisão
do dono); os testes dele mudam. Assim o site segue o master como o Chromecast. *O construtor confere num
aparelho se o Default Media Receiver liga sozinho a legenda `DEFAULT=YES` (`cast.ts` só manda o
master); se não ligar, manda `activeTrackIds` no `cast.ts`.*

### Tela (editor do título)

- **`TrackRow`**: ao lado do rótulo, um `<select>` "Idioma" com a lista curta, o valor atual se ele não
  estiver na lista (ex.: "Português" para `por`, "Indefinido" para `und`) e "Outro…", que troca por um
  campo de texto curto validado no cliente com o mesmo formato. Mudar o idioma salva na hora; se o
  rótulo está vazio, o mesmo PATCH leva `label` = nome do idioma. Rótulo preenchido nunca é tocado.
  Foco, `aria`, estados "Salvando…/Salvo/erro" como os do rótulo.
- **Legendas**: botão "Enviar legenda" no topo da seção. Abre um formulário em linha com arquivo
  (`accept=".srt,.vtt"`), Idioma (padrão `pt-BR`), Rótulo (acompanha o idioma até ser editado) e
  Arquivo (só se houver arquivo próprio; original pré-marcada). Erros do servidor no próprio
  formulário. Ao concluir, a legenda entra na lista sem recarregar a tela.
- Linha de legenda enviada: chip "Enviada" e botão "Apagar" com o `Confirm` que já existe.
- **`SourcesInfo`**: em cada fonte, botão "Refazer miniaturas e prévia". Desabilitado com "Na fila…"
  enquanto houver job ativo de miniaturas ou prévia para ela (`activeJobs`); some se a fonte não foi
  analisada.
- Mocks MSW (`apps/web/src/mocks/handlers.ts`, `fixtures.ts`): as três rotas novas e `language` nos
  dois PATCH, para conferir no simulado (`web-mock`, porta 5174).

### Testes

- Shared: `LanguageCodeSchema` (aceita `por`, `und`, `pt-BR`, `es-419`, canoniza `pt-br`; recusa `pt_BR`,
  `portugues`, vazio); `normalizeLanguage('pob') === 'pt-BR'`.
- API: SRT→VTT (tempos, numeração, CRLF, BOM, blocos inválidos, nenhuma fala); `buildMaster` com a
  regra de reserva (áudio pt × não pt, com e sem forçada, Padrão marcado vence); envio (201, 400 de
  idioma, de formato e de tamanho, 404 de fonte); apagar (enviada sim, embutida 409); probe de novo
  mantém a enviada; troca da original leva a enviada; apagar arquivo próprio remove os arquivos;
  refazer miniaturas (enfileira, 409 duplicado, 409 sem análise).
- Web: decodificação UTF-8/windows-1252; `TrackRow` preenche rótulo só se vazio; `initialSubtitle` só
  com `default`.
- Probe: legenda com `disposition.default` nasce sem Padrão; forçada mantida.
- Rodar `npm test` e `npm run check`. MariaDB (`npm run test:mysql`, ~1 h) fica a critério do dono.

## Backlog

- **Gravar nome e idioma dentro do arquivo**, como ação explícita por arquivo. Opções medidas:
  `mkvpropedit` (no lugar, só MKV, altera o arquivo real do dono via hard link; MKVToolNix não está
  instalado) ou `ffmpeg -c copy` (reescreve, quebra o hard link e duplica o espaço). Banco continua
  sendo a fonte de verdade.
- Ajuste de sincronia da legenda enviada.
- Legenda `.ass`/`.ssa`.

## O que fica para o construtor

- Nome exato das funções e componentes novos; divisão do formulário de envio em componente próprio ou
  não.
- Ordem de nulos no Prisma (`{ sort: 'asc', nulls: 'last' }` ou ordenação em memória) conforme o que
  SQLite e MariaDB aceitam.
- Mensagens de erro, desde que em português e acionáveis.
