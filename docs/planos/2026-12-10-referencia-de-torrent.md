# Plano: referência de torrent por arquivo de origem

Desenho: `docs/design/2026-12-10-referencia-de-torrent-design.md` (aprovado em 2026-12-10). O desenho é a autoridade; este plano
só reparte o trabalho.

## Base já pronta

- Contratos em `packages/shared`: `TorrentRefSchema`, `TorrentRefLinkSchema`, `UnlinkedSourceSchema`, `TitleTorrentRefsSchema`,
  `TorrentLookupSchema`, `TORRENT_REF_LINKS_MAX` (`domain/torrent.ts`) e as rotas `getTitleTorrentRefs`, `lookupTorrentRef`,
  `linkTorrentRef`, `updateTorrentRef`, `unlinkTorrentRef` (`api/routes.ts`).
- Esquema: `Torrent.magnet`, `TorrentRef`, `SourceTorrent` (`Source.torrentLink`), migração `0013_referencia_torrent` nos dois bancos.
- `apps/api/src/torrent/magnet.ts`: `buildMagnet(infoHash, name, trackers)`, `canonicalMagnet(uri)`, `magnetHasTrackers(magnet)`.

## Regras que valem para todas as partes

- O link (`magnet`) nunca vai a log, a mensagem de erro, ao registro de atividade, a `TitleDetail`, a `TorrentSchema` nem aos
  eventos `torrents:*`. A atividade guarda só código e nome.
- A atividade não ganha entidade nova (o SQLite pediria recriar a tabela): ligar e desligar usam `source`/`update`; editar o
  link usa `title`/`update`.
- `verified` sai só do servidor: tamanho medido no disco (`stat`) igual ao `file_size` do torrent.
- A referência (`torrent_refs`) não é apagada quando fica sem ligações.
- Mudança de comportamento vem com teste; textos em português; identificadores em inglês.

## Parte A: motor (consulta e link do download)

Arquivos: `apps/api/src/torrent/{service.ts,bencode.ts,transmission.ts,engine.ts}`, `apps/api/test/torrent/{service,transmission,fake-engine,bencode}*`.

- `bencode.ts`: `ParsedTorrent.trackers: string[]` (de `announce` e `announce-list`, sem repetir, na ordem).
- `service.ts`: `addMagnet` grava `magnet = canonicalMagnet(uri).magnet`; `addFile` grava `buildMagnet(infoHash, name, trackers)`.
  Nada disso entra em `TorrentSchema`.
- `TorrentService` ganha:
  - `lookup(magnet: string): Promise<TorrentLookup>`: valida o link; se o banco tem `torrent_files` desse código, responde por
    eles; senão consulta o motor seguindo a seção "Consulta pelo motor" do desenho; guarda o resultado em memória por 10 minutos.
  - `lookupCached(infoHash: string): Promise<TorrentLookup | null>`: o resultado guardado ou o do banco; nunca toca o motor.
- Erros com `AppError`: prazo estourado (504, "O torrent não respondeu a tempo; tente de novo"), código em uso (409), motor fora (503 já existente).
- Testes: consulta pelo banco não chama o motor; consulta pelo motor pausa, remove com os dados e apaga a pasta, também no
  estouro de prazo; `duplicate` não remove nada; download do mesmo código pedido durante a consulta não é apagado; código anotado
  é removido na subida; `.torrent` com `announce-list` gera link com rastreadores; `getTorrents` não traz `magnet`.

## Parte B: referências (banco, rotas, classificar, recuperação)

Arquivos: `apps/api/src/torrent/{refs.ts,refs-routes.ts,refs-backfill.ts}` (novos), `apps/api/src/catalog/incoming.ts` (só o
classificar), o arquivo que registra as rotas de torrent no app, `apps/api/test/torrent/refs*.test.ts`, teste do classificar.

- Consome da Parte A: `service.lookup` e `service.lookupCached`, recebidos por injeção
  (`{ available: boolean; lookup(magnet): Promise<TorrentLookup>; lookupCached(infoHash): Promise<TorrentLookup | null> }`); os testes usam dublê.
- Rotas dos contratos, todas com `permission: 'torrent.manage'`. `linkTorrentRef`: arquivos vêm de `lookupCached`; sem eles, 409
  "Consulte o link de novo"; `sourceId` fora do título, 404; origem já ligada é trocada; `verified` pelo `stat` do arquivo da origem.
  `updateTorrentRef`: código diferente, 409 "É outro torrent; refaça a ligação". `origin` da referência criada pelo card: `manual`.
- Classificar: ampliar a leitura do vínculo (posição, caminho, tamanho, código, nome, `magnet`, `origin` do torrent), gravar
  referência e ligação na transação da origem, medir o arquivo depois de movido e marcar `verified`.
- Recuperação (`refs-backfill.ts`), uma vez na subida, marca gravada em `settings` com chave fora do registro `SETTINGS`;
  cadeia de atividade como no desenho; tamanho único sem cadeia liga como não conferido; registra as contagens no log.
- Testes: os do desenho (seção Testes, itens de API que não são da Parte A).

## Parte C: tela

Arquivos: `apps/web/src/lib/editor/TorrentRefs.svelte` e ajudantes novos em `apps/web/src/lib/editor/`, `apps/web/src/routes/admin/titulos/[id]/+page.svelte`
(só incluir a seção), `apps/web/src/lib/torrent/MagnetField.svelte` (rótulo do botão configurável, sem mudar o padrão),
`apps/web/src/mocks/*` (rotas novas), testes ao lado.

- Seção "Origem dos arquivos" como no desenho, só com `torrent.manage`. Pareamento por tamanho exato num ajudante puro com teste.
- Estados: carregando, vazio, erro, motor indisponível (`available: false` esconde "Informar link" e explica), consulta em
  andamento, prazo estourado, conferido e não conferido, link sem rastreadores.

## Parte D: teste da migração

Arquivo: `apps/api/test/db.migracao-0013.test.ts`, no molde do `db.migracao-0012.test.ts`: banco de antes da 0013 com um torrent,
um título e uma origem; aplica a 0013; confere a coluna nova, as duas tabelas, as travas (`origin`, `verified`), a unicidade
de `source_id` e de `info_hash` e a cascata ao apagar a origem.

## Fecho

`npm run check`, `npm run test:mysql` no MariaDB local de teste, documentação (`docs/features/torrent.md`, `web-telas.md`,
`api-catalogo.md`, `CHANGELOG.md`) e conferência da tela no navegador com os mocks.
