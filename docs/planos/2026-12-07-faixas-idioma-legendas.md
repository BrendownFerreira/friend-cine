# Idioma das faixas, legenda enviada e refazer miniaturas: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** idioma editável (com região) em cada faixa, regra "Padrão manda, português de
reserva" no master, envio e remoção de legenda `.srt`/`.vtt` e botão "Refazer miniaturas e prévia".

**Arquitetura:** o contrato em `packages/shared` cresce primeiro (os mocks vêm junto, porque o tipo
obriga); uma migração `0003` escrita à mão deixa `subtitle_tracks.stream_index` nulo (= legenda
enviada); a API ganha um módulo puro de conversão SRT/VTT e três rotas no plugin de mídia; a regra de
reserva fica em `buildMaster`; a web ganha seletor de idioma, formulário de envio e o botão.

**Tecnologias:** Fastify 5, Prisma 7, SQLite e MariaDB, Zod, SvelteKit (Svelte 5, runes), Vitest, MSW.

**Spec:** `docs/design/2026-12-07-faixas-idioma-legendas-design.md` (aprovado pelo dono em 2026-12-07: "sim").

**Conferido em:** 6ac60f2 docs(design): idioma editável das faixas, legenda enviada e refazer miniaturas

## Restrições globais

- Commits sem `Co-Authored-By` e sem citar ferramenta de IA; nada de `CLAUDE.md`, `.claude/`,
  `AGENTS.md`, `.superpowers/` no git.
- **Não rode `npm run db:migracao`.** Migração `0003_legendas_enviadas` escrita à mão, uma por banco;
  depois de mudar `apps/api/prisma/schema.prisma`, rode `npm run db:gerar` (gera o derivado SQLite).
- Não toque o MariaDB real (`fcine`, 192.168.2.21). `npm run test:mysql` (~1 h) só se o dono pedir.
- Nunca apague `data/integracao`.
- Arquivos CRLF: confira `git ls-files --eol <arquivo>` antes de editar e mantenha o fim de linha.
- Textos de tela, erros e comentários em português; código novo segue o vizinho (ESM, imports `.js` na API).
- Nada grava em `DATA_DIR/originals` (hard links do dono). Legendas enviadas só em `media/`.
- Testes: `npx vitest run <arquivo>` (conferido: rodou `packages/shared/test/language.test.ts` e
  `apps/web/src/lib/player/subtitle-default.test.ts`, 8 testes passando, em 6ac60f2). No fim: `npm run check`.

## Onde o plano se afasta do desenho

1. **Cache das miniaturas**: o desenho pedia `?v=` nas URLs. Os caminhos já ficam no banco
   (`thumbs_vtt_path`, `poster_path`, `preview_path`) e há três leitores (`getPlayable`,
   `toTitle` em `service.ts` e `playableMediaUrls` em `catalog/mappers.ts`). Então o plano põe o
   carimbo **no nome do arquivo** (`thumbs-<ms>/`, `poster-<ms>.jpg`, `preview-<ms>.mp4`) e apaga o
   anterior. O efeito é o mesmo (URL nova a cada refação) e nenhum leitor muda.
2. **`normalizeLanguage`**: o desenho dizia só "`pob` vira `pt-BR`". O plano trata também `pt-BR` e
   `pt_BR` como `pt-BR`, porque o dono pediu região e hoje `pt-BR` no MKV vira `por`. `pt` e `por`
   seguem `por`. Muda uma linha esperada em `apps/api/test/media/pipeline.test.ts:48` (o áudio
   `language=pt-BR` do fixture passa a sair `pt-BR`).

## Revisão: o que os testes das tarefas não cobrem sozinhos

1. Legenda `.srt` em windows-1252 com acento ("Não") chega legível no player → teste na Tarefa 9.
2. Analisar a fonte de novo (retry do probe) não apaga a legenda enviada → teste na Tarefa 4.
3. Trocar a original com uma legenda enviada marcada como Padrão: ela segue Padrão na nova → teste na Tarefa 5.
4. `.srt` com CRLF, BOM e numeração ausente vira VTT válido → teste na Tarefa 3.
5. Mudar o idioma de faixa com rótulo "COMPLETA PT-BR" não toca o rótulo → teste na Tarefa 8.

---

### Tarefa 1: contrato compartilhado e mocks

**Files:**
- Modify: `packages/shared/src/rules/language.ts`, `packages/shared/src/domain/entities.ts:162-178`,
  `packages/shared/src/api/routes.ts:249-258`
- Modify: `apps/web/src/mocks/handlers.ts:279-288`, `apps/web/src/mocks/fixtures.ts`
- Test: `packages/shared/test/language.test.ts`, `packages/shared/test/contracts.test.ts`, `apps/web/src/mocks/handlers.test.ts`

**Interfaces:**
- Produces (exportados de `@friend-cine/shared`):
  - `LanguageCodeSchema: z.ZodType<string>`: base 2–3 letras minúsculas, região opcional `[A-Z]{2}` ou `\d{3}`; `.transform` canoniza com `Intl.getCanonicalLocales` (`pt-br` → `pt-BR`); aceita `und`.
  - `COMMON_LANGUAGES: readonly string[]` = `['pt-BR','pt-PT','en','es-419','es-ES','fr','it','de','ja','ko','zh','ru']`.
  - `SUBTITLE_MAX_BYTES = 2 * 1024 * 1024`.
  - `SubtitleTrackSchema.streamIndex: z.number().int().nonnegative().nullable()`.
  - Rotas: `updateAudioTrack.body` e `updateSubtitleTrack.body` ganham `language: LanguageCodeSchema`;
    `addSubtitle` (`POST /api/v1/sources/:id/subtitles`, body `{ filename: z.string().min(1).max(255), language: LanguageCodeSchema, label: z.string().max(60).nullable(), content: z.string().min(1).max(SUBTITLE_MAX_BYTES) }`, response `SubtitleTrackSchema`);
    `deleteSubtitleTrack` (`DELETE /api/v1/subtitle-tracks/:id`, response `{ ok: true }` como `deleteSource`);
    `refreshThumbnails` (`POST /api/v1/sources/:id/refresh-thumbnails`, sem body, response `z.array(JobSchema)`).

- [ ] **Passo 1: testes que falham**

```ts
// language.test.ts (substitui o primeiro it)
it('português: região do Brasil guardada, sem região vira por', () => {
  for (const c of ['pt-br', 'pt_BR', 'pob']) expect(normalizeLanguage(c)).toBe('pt-BR');
  for (const c of ['pt', 'por']) expect(normalizeLanguage(c)).toBe('por');
});
describe('LanguageCodeSchema', () => {
  it('aceita e canoniza', () => {
    for (const [i, o] of [['por', 'por'], ['und', 'und'], ['pt-BR', 'pt-BR'], ['pt-br', 'pt-BR'], ['es-419', 'es-419'], ['en', 'en']])
      expect(LanguageCodeSchema.parse(i)).toBe(o);
  });
  it('recusa', () => {
    for (const c of ['pt_BR', 'portugues', '', 'p', 'pt-BRA', 'pt-'])
      expect(LanguageCodeSchema.safeParse(c).success).toBe(false);
  });
});
// contracts.test.ts
expect(routes.addSubtitle.path).toBe('/api/v1/sources/:id/subtitles');
expect(routes.deleteSubtitleTrack.method).toBe('DELETE');
expect(routes.refreshThumbnails.path).toBe('/api/v1/sources/:id/refresh-thumbnails');
expect(routes.updateSubtitleTrack.body.safeParse({ language: 'pt-BR' }).success).toBe(true);
expect(routes.addSubtitle.body.safeParse({ filename: 'a.srt', language: 'xx_YY', label: null, content: 'x' }).success).toBe(false);
```

- [ ] **Passo 2:** `npx vitest run packages/shared/test` → falha (símbolos inexistentes).
- [ ] **Passo 3:** implemente as interfaces acima. Em `normalizeLanguage`, antes do corte por `-`,
  `/^(pt[-_]br|pob)$/i` devolve `pt-BR`.
- [ ] **Passo 4: mocks.** `handlers.ts`: `addSubtitle` empurra uma `SubtitleTrack` com
  `streamIndex: null`, `format: 'webvtt'`, `state: 'ready'`, `vttUrl` do demo pt, no playable dono da
  fonte (404 se não houver); `deleteSubtitleTrack` remove só se `streamIndex === null` (senão `Fail('CONFLICT', 'Só legenda enviada pode ser apagada', 409)`);
  `refreshThumbnails` devolve dois jobs `thumbnails`/`preview` `queued` e os põe em `fixtures.jobs`.
  `fixtures.ts`: uma legenda enviada (`streamIndex: null`, rótulo "Enviada PT-BR") no primeiro playable pronto.
  Teste em `handlers.test.ts`: enviar → aparece em `getPlayable`; apagar a enviada → 200; apagar embutida → 409.
- [ ] **Passo 5:** `npx vitest run packages/shared/test apps/web/src/mocks` → passa; `npx tsc -b` sem erro.
- [ ] **Passo 6: commit** `feat(shared): idioma com região, legenda enviada e refazer miniaturas no contrato`

### Tarefa 2: migração `0003_legendas_enviadas`

**Files:**
- Modify: `apps/api/prisma/schema.prisma:183` (`streamIndex Int? @map("stream_index")`), derivado SQLite via `npm run db:gerar`
- Create: `apps/api/prisma/sqlite/migrations/0003_legendas_enviadas/migration.sql`, `apps/api/prisma/mysql/migrations/0003_legendas_enviadas/migration.sql`
- Test: `apps/api/test/db.copiar.test.ts`

- [ ] **Passo 1:** em `db.copiar.test.ts`, acrescente ao INSERT de legendas uma linha com
  `stream_index` NULL (id 42, `vtt_path` `'11/legendas/a.vtt'`, `state` `'ready'`) e afirme que a cópia
  a traz com `streamIndex === null`. Rode `npx vitest run apps/api/test/db.copiar.test.ts` → falha (NOT NULL).
- [ ] **Passo 2:** MariaDB: `ALTER TABLE \`subtitle_tracks\` MODIFY \`stream_index\` INTEGER NULL;`.
  SQLite: o padrão "RedefineTables" do Prisma (`PRAGMA defer_foreign_keys=ON; PRAGMA foreign_keys=OFF;`,
  `CREATE TABLE "new_subtitle_tracks"` igual a `0001_inicial/migration.sql:140-157` com `"stream_index" INTEGER`,
  `INSERT INTO ... SELECT`, `DROP`, `ALTER TABLE ... RENAME`, recria `subtitle_tracks_source`, `PRAGMA foreign_keys=ON; PRAGMA defer_foreign_keys=OFF;`).
- [ ] **Passo 3:** `npx vitest run apps/api/test/db.copiar.test.ts apps/api/test/db.test.ts` → passa.
- [ ] **Passo 4: commit** `feat(api): legenda enviada tem stream_index nulo (migração 0003)`

### Tarefa 3: conversão SRT/VTT

**Files:**
- Create: `apps/api/src/media/subtitle-file.ts`
- Test: `apps/api/test/media/subtitle-file.test.ts`

**Interfaces:**
- Produces: `toWebVtt(content: string, ext: 'srt' | 'vtt'): { vtt: string; end: number }` — `end` em
  segundos (fim da última fala). Lança `AppError('VALIDATION', 'O arquivo não tem falas de legenda reconhecíveis', 400)` sem fala válida.

- [ ] **Passo 1: testes que falham**

```ts
it('SRT com BOM, CRLF e numeração vira VTT', () => {
  const r = toWebVtt('﻿1\r\n00:00:01,000 --> 00:00:03,500\r\nOlá\r\n\r\n2\r\n00:01:02,250 --> 00:01:04,000\r\nNão <i>mesmo</i>\r\n', 'srt');
  expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nOlá\n\n00:01:02.250 --> 00:01:04.000\nNão <i>mesmo</i>\n');
  expect(r.end).toBe(64);
});
it('SRT sem numeração e com bloco quebrado: ignora o bloco sem tempo', () => {
  const r = toWebVtt('00:00:01,000 --> 00:00:02,000\nA\n\nlixo\n\n00:00:03,000 --> 00:00:04,000\nB\n', 'srt');
  expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA\n\n00:00:03.000 --> 00:00:04.000\nB\n');
});
it('VTT válido é regravado limpo; sem cabeçalho é recusado', () => {
  expect(toWebVtt('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nOi\n', 'vtt').vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000 align:start\nOi\n');
  expect(() => toWebVtt('00:01.000 --> 00:02.000\nOi\n', 'vtt')).toThrow(/falas de legenda/);
});
it('texto sem fala é recusado', () => expect(() => toWebVtt('oi\n\ntchau', 'srt')).toThrow(/falas de legenda/));
```

- [ ] **Passo 2:** `npx vitest run apps/api/test/media/subtitle-file.test.ts` → falha (módulo inexistente).
- [ ] **Passo 3:** implemente. Tempo aceito: `(HH:)?MM:SS[,.]mmm`, saída sempre `HH:MM:SS.mmm`;
  configurações de fala do VTT (texto depois do segundo tempo) preservadas; linhas `NOTE`/`STYLE` do VTT descartadas.
- [ ] **Passo 4:** mesmo comando → passa. **Commit** `feat(api): conversão de SRT e VTT enviados para WebVTT`

### Tarefa 4: enviar, apagar e proteger a legenda enviada

**Files:**
- Modify: `apps/api/src/media/service.ts` (novos `addSubtitle`, `deleteSubtitleTrack`; `prepareSource:420`; `getPlayable:277`; `master:310`; `toSubtitle:738`), `apps/api/src/media/plugin.ts` (rotas), `apps/api/src/media/probe.ts:153,174` 
- Test: `apps/api/test/media/subtitles-upload.test.ts` (novo, molde de `playable.test.ts`: `setupMedia`, `seed`, `cleanup`), `apps/api/test/media/pipeline.test.ts:48`

**Interfaces:**
- Consumes: `toWebVtt` (Tarefa 3), rotas da Tarefa 1.
- Produces: `MediaService.addSubtitle(sourceId: number, body: { filename: string; language: string; label: string | null; content: string }, actor: string): Promise<SubtitleTrack>`;
  `MediaService.deleteSubtitleTrack(id: number, actor: string): Promise<void>`;
  Constante exportada `UPLOADED_SUBS_DIR = 'legendas'` em `service.ts`.

- [ ] **Passo 1: testes que falham** (`subtitles-upload.test.ts`; fonte com `width`/`duration` preenchidos à mão no `seed`)
  - `envio .srt: 200, linha com streamIndex null, format 'webvtt', state 'ready', vttUrl /media/<p>/legendas/<nome>.vtt; .vtt e .m3u8 existem; atividade subtitle_track/upload`
  - `extensão .ass → 400`; `language 'xx_YY' → 400`; `content com 2 MB + 1 → 400 ou 413`; `fonte inexistente → 404`
  - `master da fonte lista a enviada depois das extraídas` (crie uma extraída `ready` à mão com `streamIndex: 2`)
  - `apagar enviada: 200, linha e arquivos somem, atividade subtitle_track/delete`; `apagar extraída → 409`
  - `probe de novo (media.sourceAdded + drain) mantém a enviada` — usa `makeH264` de `fixtures.ts`
  - `probe: legenda com disposition.default nasce isDefault false` (`parseProbe` com stream de legenda `disposition: { default: 1 }`)
- [ ] **Passo 2:** `npx vitest run apps/api/test/media/subtitles-upload.test.ts` → falha.
- [ ] **Passo 3: implemente.**
  - `addSubtitle`: extensão de `filename` (minúscula) `srt`|`vtt`, senão 400 "Envie um arquivo .srt ou .vtt";
    `toWebVtt`; nome aleatório `randomUUID()`; grava `media/<p>/legendas/<nome>.vtt` e `.m3u8`
    (`subtitlePlaylist(\`${nome}.vtt\`, Math.max(1, end))`); transação com `lockPlayable`, relê a fonte
    (404), cria a linha (`streamIndex: null, format: 'webvtt', supported: 1, state: 'ready', label: cleanLabel(label)`)
    e `recordActivity` (`entity 'subtitle_track', action 'upload', summary \`Enviou a legenda ${label ?? language}\``).
    Se a transação falhar, apaga os dois arquivos e relança.
  - `deleteSubtitleTrack`: 404 se não existe; 409 "Só legenda enviada pode ser apagada" se `streamIndex !== null`;
    transação apaga e registra; depois remove `.vtt` e `.m3u8` (falha vira aviso no log).
  - Plugin: as três rotas como as vizinhas, com `requireActor`; `addSubtitle` com `bodyLimit: 3 * 1024 * 1024`.
  - `prepareSource`: `where: { sourceId, supported: 1, streamIndex: { not: null } }`.
  - `probe.ts`: `deleteMany` com `streamIndex: { not: null }`; legenda `isDefault: false`.
  - `getPlayable` e `master`: ordem `[{ sourceId }, { streamIndex: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]`
    (se o Prisma recusar `nulls` num dos bancos, ordene em memória e diga no commit).
  - `pipeline.test.ts:48`: `'por'` do áudio `pt-BR` passa a `'pt-BR'` (afastamento 2).
- [ ] **Passo 4:** `npx vitest run apps/api/test/media` → passa. **Commit** `feat(api): enviar e apagar legenda .srt/.vtt`

### Tarefa 5: troca da original leva a enviada; apagar arquivo próprio limpa

**Files:**
- Modify: `apps/api/src/uploads/tus.ts:128-172` (`replaceOriginal`), `apps/api/src/catalog/delete.ts:143-165` (`deleteSource`)
- Test: `apps/api/test/replace-original.test.ts`, `apps/api/test/catalog/delete.test.ts`

- [ ] **Passo 1: testes que falham**
  - `replace-original`: `troca leva a legenda enviada (mesmos language, label, isDefault, forced, enabled, vttPath) para a nova fonte e o arquivo segue no disco`
  - `delete`: `apagar arquivo próprio remove os .vtt/.m3u8 das legendas enviadas dele`
- [ ] **Passo 2:** `npx vitest run apps/api/test/replace-original.test.ts apps/api/test/catalog/delete.test.ts` → falha.
- [ ] **Passo 3:** `replaceOriginal`, dentro da transação: antes de `tx.source.delete`, lê
  `tx.subtitleTrack.findMany({ where: { sourceId: old.id, streamIndex: null } })`; depois de `insertSource`,
  `createMany` com os mesmos campos e `sourceId: id`. `deleteSource`: lê os `vttPath` das enviadas antes da
  transação e, depois dela, junta à remoção os `.vtt` e os `.m3u8` (mesmo `resolveInside(mediaBase, …)`).
- [ ] **Passo 4:** mesmo comando → passa. **Commit** `feat(api): legenda enviada sobrevive à troca da original`

### Tarefa 6: regra de reserva no master e "Padrão vence a forçada" no player

**Files:**
- Modify: `apps/api/src/media/hls.ts:72-93`, `apps/web/src/lib/player/subtitle-default.ts`
- Test: `apps/api/test/media/plan.test.ts:202-229`, `apps/web/src/lib/player/subtitle-default.test.ts`

**Interfaces:**
- Produces: `isPortuguese(code: string): boolean` em `hls.ts` (base `pt` ou `por`); `ptRank(code)` ordena `pt-BR` < `pt`/`por` < `pt-PT`.

- [ ] **Passo 1: testes que falham** (helper `sub(language, forced, is_default)` no arquivo)
  - `nenhuma Padrão, áudio eng: DEFAULT=YES na pt-BR completa, mesmo com a forçada pt antes na lista`
  - `nenhuma Padrão, áudio eng, só forçada pt: DEFAULT=YES na forçada`
  - `nenhuma Padrão, áudio por: só a forçada pt ganha DEFAULT=YES; a completa fica NO`
  - `nenhuma Padrão, áudio und: igual ao áudio por`
  - `com Padrão marcado: só ela tem DEFAULT=YES (a regra não entra)`
  - `pt-BR vence por, que vence pt-PT`
  - o teste atual (linha 213) passa a esperar `NAME="Forçada",LANGUAGE="por",DEFAULT=YES,AUTOSELECT=YES,FORCED=YES` (áudio inicial `por`).
  - `subtitle-default.test.ts`: `'Padrão vence a forçada'` → `initialSubtitle([{ forced: true }, { default: true }])` é `1`;
    `'só forçada sem default fica desligada'` → `[{ forced: true }, {}]` é `-1`. Apague o caso "prefere a forçada à padrão".
- [ ] **Passo 2:** `npx vitest run apps/api/test/media/plan.test.ts apps/web/src/lib/player/subtitle-default.test.ts` → falha.
- [ ] **Passo 3:** em `buildMaster`, calcule `defaultSub` (a marcada; senão a reserva do desenho) e use
  `s === defaultSub` em `DEFAULT`/`AUTOSELECT`. `initialSubtitle` devolve `findIndex(t => t.default)`;
  atualize o comentário dele.
- [ ] **Passo 4:** mesmo comando → passa. **Commit** `feat: português de reserva no master e Padrão vence a forçada`

### Tarefa 7: refazer miniaturas e prévia

**Files:**
- Modify: `apps/api/src/media/service.ts` (`refreshThumbnails`; `thumbnailsHandler:549`; `previewHandler:566`), `apps/api/src/media/plugin.ts`
- Test: `apps/api/test/media/refresh-thumbnails.test.ts` (novo, molde de `playable.test.ts`)

**Interfaces:**
- Produces: `MediaService.refreshThumbnails(sourceId: number, actor: string): Promise<Job[]>`.

- [ ] **Passo 1: testes que falham**
  - `enfileira thumbnails e preview com PRIORITY.manual e grava atividade source/update com resumo "Pediu para refazer miniaturas e prévia"` (sem ação nova no enum `ActivityAction`)
  - `de novo com os jobs na fila → 409 "Miniaturas e prévia já estão na fila"`
  - `fonte sem análise (width nulo) → 409 "Este arquivo ainda não foi analisado"`
  - `depois de rodar (makeClip + drain), poster_path, preview_path e thumbs_vtt_path mudam de nome e os antigos somem do disco`
- [ ] **Passo 2:** `npx vitest run apps/api/test/media/refresh-thumbnails.test.ts` → falha.
- [ ] **Passo 3:** `refreshThumbnails`: transação com `lockPlayable`, confere job ativo
  (`kind in ['thumbnails','preview'], targetType 'source', targetId`), enfileira os dois, `recordActivity`,
  depois `this.queue.enqueued(jobs)`. Handlers: carimbo `Date.now()` nos nomes (afastamento 1); depois do
  `updateMany`, remove o caminho anterior se for diferente.
- [ ] **Passo 4:** `npx vitest run apps/api/test/media` → passa. **Commit** `feat(api): refazer miniaturas e prévia de uma fonte`

### Tarefa 8: idioma editável na tela

**Files:**
- Modify: `apps/api/src/media/service.ts:220-260` (`language` nos dois `update…Track`), `apps/web/src/lib/editor/TrackRow.svelte`, `apps/web/src/lib/editor/tracks.ts`
- Create: `apps/web/src/lib/editor/LanguageSelect.svelte`
- Test: `apps/web/src/lib/editor/tracks.test.ts`, `apps/api/test/media/subtitles-upload.test.ts`

**Interfaces:**
- Produces: `languagePatch(track: { label: string | null }, language: string): { language: string; label?: string }` em `tracks.ts`
  (leva `label: languageName(language)` só se `track.label` é nulo); `LanguageSelect` com props
  `{ value: string; id: string; onchange: (code: string) => void; disabled?: boolean }`.

- [ ] **Passo 1: testes que falham**
  - `tracks.test.ts`: `languagePatch({ label: 'COMPLETA PT-BR' }, 'pt-BR')` é `{ language: 'pt-BR' }`;
    `languagePatch({ label: null }, 'es-419')` é `{ language: 'es-419', label: 'Espanhol (América Latina)' }`.
  - API: `PATCH audio-tracks/:id { language: 'pt-br' }` grava `pt-BR`; `{ language: 'xx_YY' }` → 400.
- [ ] **Passo 2:** `npx vitest run apps/web/src/lib/editor/tracks.test.ts apps/api/test/media/subtitles-upload.test.ts` → falha.
- [ ] **Passo 3:** service aceita `language` em `fields`. `LanguageSelect`: `<select>` com `COMMON_LANGUAGES`
  (nome por `languageName`), o valor atual se não estiver na lista (`und` → "Indefinido"), e "Outro…" que troca
  por `<input>` curto validado com `LanguageCodeSchema` no blur/Enter (erro em texto). `TrackRow` põe o seletor
  antes do rótulo, com `<label class="visually-hidden">Idioma</label>`, e chama `run(languagePatch(track, code))`.
  Na tela larga a grade vira `1fr minmax(160px,200px) minmax(180px,240px) auto`.
- [ ] **Passo 4:** mesmo comando → passa; `npm -w @friend-cine/web run check` sem erro. **Commit** `feat(web): idioma editável nas faixas de áudio e legenda`

### Tarefa 9: enviar e apagar legenda na tela

**Files:**
- Create: `apps/web/src/lib/editor/SubtitleUpload.svelte`, `apps/web/src/lib/editor/subtitle-file.ts`
- Modify: `apps/web/src/lib/editor/SubtitleTracks.svelte`, `apps/web/src/lib/editor/PlayablePanel.svelte:64-66`
- Test: `apps/web/src/lib/editor/subtitle-file.test.ts`

**Interfaces:**
- Consumes: `addSubtitle`, `deleteSubtitleTrack`, `SUBTITLE_MAX_BYTES` (Tarefa 1); `LanguageSelect` (Tarefa 8); `Confirm.svelte`.
- Produces: `decodeSubtitle(bytes: Uint8Array): string` (UTF-8 estrito, senão `windows-1252`; sem BOM).
  `SubtitleTracks` ganha props `sources: { id: number; role: 'original' | 'custom'; slot: string | null }[]`,
  `onadd: (t: SubtitleTrack) => void`, `onremove: (id: number) => void`.

- [ ] **Passo 1: testes que falham**

```ts
it('UTF-8 passa', () => expect(decodeSubtitle(new TextEncoder().encode('Não'))).toBe('Não'));
it('windows-1252 vira texto certo', () => expect(decodeSubtitle(new Uint8Array([0x4e, 0xe3, 0x6f]))).toBe('Não'));
it('tira o BOM', () => expect(decodeSubtitle(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe('A'));
```

- [ ] **Passo 2:** `npx vitest run apps/web/src/lib/editor/subtitle-file.test.ts` → falha.
- [ ] **Passo 3:** `SubtitleUpload`: botão "Enviar legenda" abre formulário em linha: arquivo
  (`accept=".srt,.vtt"`; acima de `SUBTITLE_MAX_BYTES` o erro sai sem enviar), Idioma (`pt-BR`), Rótulo
  (acompanha `languageName(idioma)` até ser editado), Arquivo (só com fonte custom; original pré-marcada),
  "Enviar"/"Cancelar", estado "Enviando…", erro do servidor em `role="alert"`. `SubtitleTracks`: chip
  "Enviada" e botão "Apagar" (com `Confirm`) quando `streamIndex === null`. `PlayablePanel` passa `sources`
  e atualiza `detail.subtitleTracks` em `onadd`/`onremove`; o hint da seção vira "Forçada toca sozinha, só
  com as falas em outra língua. Envie um .srt ou .vtt se faltar alguma."
- [ ] **Passo 4:** mesmo comando → passa; `npm -w @friend-cine/web run check`. **Commit** `feat(web): enviar e apagar legenda no editor do título`

### Tarefa 10: botão "Refazer miniaturas e prévia"

**Files:**
- Modify: `apps/web/src/lib/editor/SourcesInfo.svelte`, `apps/web/src/lib/editor/PlayablePanel.svelte:68-70`

- [ ] **Passo 1:** `SourcesInfo` ganha prop `activeJobs` (de `detail.activeJobs`). Em cada fonte com
  `probe`/`width`, botão "Refazer miniaturas e prévia"; com job ativo `thumbnails`/`preview` daquela fonte
  (`targetType === 'source' && targetId === s.id`), botão desabilitado com o texto "Na fila…". Clique chama
  `refreshThumbnails` e `onreload()`; erro na linha da fonte como o de apagar.
- [ ] **Passo 2:** `npm -w @friend-cine/web run check` sem erro. **Commit** `feat(web): refazer miniaturas e prévia por arquivo`

### Tarefa 11: documentação e conferência

**Files:**
- Modify: `docs/midia.md:39-45` (legenda enviada, regra de reserva, carimbo das miniaturas), `docs/features/web-telas.md` (editor), `docs/features/api-catalogo.md` se listar rotas de mídia, `CHANGELOG.md`

- [ ] **Passo 1:** documente as três rotas, a regra de reserva e o backlog (gravar no arquivo).
- [ ] **Passo 2:** `npm run check` → verde (registre o número de testes).
- [ ] **Passo 3:** simulado `web-mock` (porta 5174): editar título → mudar idioma de faixa sem rótulo
  (rótulo preenche), com rótulo (não muda), enviar legenda, apagar a enviada, refazer miniaturas; tela de
  375 px e de 1280 px; console sem erro. Capturas como prova.
- [ ] **Passo 4: commit** `docs: legenda enviada, idioma das faixas e refazer miniaturas`
