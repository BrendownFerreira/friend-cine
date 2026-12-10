import { routes } from '@friend-cine/shared';
import type { FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { recordActivity } from '../../src/activity.js';
import { BACKFILL_KEY, backfillTorrentRefs } from '../../src/torrent/refs-backfill.js';
import { closeApps, makeApp, seedMovie } from '../catalog/helpers.js';
import { seedTorrent } from './seed.js';

afterEach(closeApps);

const ANA = { name: 'Ana', accountId: null };

/** Log de mentira que guarda o que foi registrado. */
function fakeLog() {
  const lines: unknown[] = [];
  const keep = (...a: unknown[]) => void lines.push(a);
  return { lines, log: { info: keep, warn: keep, error: keep } as unknown as FastifyBaseLogger };
}

/**
 * O acervo como ficava antes da referência: torrent entregue (atividades `upload` e `download` como a entrega grava), um
 * vídeo classificado, um descartado e um ainda na Entrada; a referência que o classificar de hoje cria é apagada.
 */
async function legacy() {
  const t = await makeApp({ scanIntervalMs: 0 });
  const s = await seedTorrent(t.db, t.dataDir, { videos: ['A.2020.mkv', 'B.2021.mkv', 'C.2022.mkv'] });
  for (const v of s.videos)
    await recordActivity(t.db, { actor: ANA, entity: 'incoming', entityId: v.incomingId, action: 'upload', before: null, after: { filename: v.path.split('/').pop(), size: 5 }, summary: 'baixado' });
  await recordActivity(t.db, { actor: ANA, entity: 'torrent', entityId: s.id, action: 'download', before: null, after: { state: 'done' }, summary: 'baixado' });
  const classified = await t.app.inject({
    method: 'POST', url: routes.classifyIncoming.path.replace(':id', String(s.videos[0]!.incomingId)), headers: t.actorHeaders, payload: { newTitle: { kind: 'movie', name: 'A' } },
  });
  expect(classified.statusCode).toBe(200);
  const discarded = await t.app.inject({ method: 'DELETE', url: routes.discardIncoming.path.replace(':id', String(s.videos[1]!.incomingId)), headers: t.actorHeaders });
  expect(discarded.statusCode).toBe(200);
  await t.db.torrentRef.deleteMany(); // como se o classificar fosse o de antes
  const sourceA = (await t.db.source.findFirstOrThrow({ where: { playable: { titleId: classified.json().titleId } } })).id;
  // uma origem solta de 5 bytes: se descartado ou item da Entrada caíssem no "tamanho único", ligariam nela
  const loose = await seedMovie(t.db, { name: 'Solto' });
  await t.db.source.update({ where: { id: loose.sourceId }, data: { size: 5n } });
  return { ...t, s, sourceA, loose };
}

describe('recuperação das referências do acervo', () => {
  it('segue a cadeia da atividade, pula descartado e item da Entrada, liga tamanho único como não conferido e é idempotente', async () => {
    const t = await legacy();
    // outro torrent, sem atividade: o arquivo dele bate com uma única origem de 777 bytes
    const now = new Date();
    const other = await t.db.torrent.create({
      data: { infoHash: 'd'.repeat(40), name: 'Avulso', origin: 'magnet', state: 'done', addedBy: 'Bia', magnet: `magnet:?xt=urn:btih:${'d'.repeat(40)}&dn=Avulso`, createdAt: now, updatedAt: now },
    });
    await t.db.torrentFile.create({ data: { torrentId: other.id, fileIndex: 0, path: 'Avulso/F.mkv', size: 777n, kind: 'video', chosen: 1, createdAt: now } });
    const single = await seedMovie(t.db, { name: 'Único' });
    await t.db.source.update({ where: { id: single.sourceId }, data: { size: 777n } });

    const { lines, log } = fakeLog();
    await backfillTorrentRefs(t.db, t.dataDir, log);
    const links = await t.db.sourceTorrent.findMany({ include: { ref: true }, orderBy: { id: 'asc' } });
    expect(links.map((l) => [l.sourceId, l.fileIndex, l.filePath, l.fileSize, l.verified, l.ref.infoHash, l.ref.origin, l.ref.magnet, l.createdBy])).toEqual([
      [t.sourceA, 0, 'Pacote/A.2020.mkv', 5n, 1, 'a'.repeat(40), 'recovered', `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Pacote`, 'Ana'],
      [single.sourceId, 0, 'Avulso/F.mkv', 777n, 0, 'd'.repeat(40), 'recovered', `magnet:?xt=urn:btih:${'d'.repeat(40)}&dn=Avulso`, 'Bia'],
    ]);
    const counts = { verified: 1, unverified: 1, linked: 0, inIncoming: 1, discarded: 1, skipped: 0 };
    expect((await t.db.setting.findUniqueOrThrow({ where: { key: BACKFILL_KEY } })).value).toEqual(counts);
    expect(lines).toEqual([[counts, 'Referências de torrent recuperadas do histórico']]);

    // segunda subida: a marca impede; sem a marca, também não duplica nem troca
    await backfillTorrentRefs(t.db, t.dataDir, log);
    expect(lines).toHaveLength(1);
    await t.db.setting.deleteMany({ where: { key: BACKFILL_KEY } });
    await backfillTorrentRefs(t.db, t.dataDir, log);
    expect(await t.db.sourceTorrent.count()).toBe(2);
    expect(await t.db.torrentRef.count()).toBe(2);
    expect((await t.db.setting.findUniqueOrThrow({ where: { key: BACKFILL_KEY } })).value).toEqual({ ...counts, verified: 0, unverified: 0, linked: 2 });
  });

  it('descartado sem `upload` casável não cai no tamanho único: com a entrega registrada, fica sem ligação', async () => {
    const t = await legacy();
    await t.db.activity.deleteMany({ where: { entity: 'incoming', entityId: t.s.videos[1]!.incomingId, action: 'upload' } });
    await backfillTorrentRefs(t.db, t.dataDir, fakeLog().log);
    expect(await t.db.sourceTorrent.findFirst({ where: { sourceId: t.loose.sourceId } })).toBeNull();
    expect((await t.db.setting.findUniqueOrThrow({ where: { key: BACKFILL_KEY } })).value).toEqual({ verified: 1, unverified: 0, linked: 0, inIncoming: 1, discarded: 0, skipped: 1 });
  });

  it('troca um link guardado sem rastreadores pelo do torrent, e nunca um que já tem', async () => {
    const t = await legacy();
    const [A, D] = ['a'.repeat(40), 'd'.repeat(40)];
    const tr = (u: string) => `&tr=${encodeURIComponent(`https://t.example/${u}`)}`;
    const now = new Date();
    const ref = (infoHash: string, magnet: string) => t.db.torrentRef.create({ data: { infoHash, name: 'X', magnet, origin: 'manual', createdBy: 'Bia', createdAt: now, updatedAt: now } });
    const fullA = `magnet:?xt=urn:btih:${A}&dn=Pacote${tr('novo')}`;
    await t.db.torrent.update({ where: { id: t.s.id }, data: { magnet: fullA } });
    await ref(A, `magnet:?xt=urn:btih:${A}&dn=Pacote`);
    // outro torrent, sem atividade: liga pelo tamanho único a uma origem de 777 bytes
    const keep = `magnet:?xt=urn:btih:${D}&dn=Avulso${tr('guardado')}`;
    const other = await t.db.torrent.create({
      data: { infoHash: D, name: 'Avulso', origin: 'magnet', state: 'done', addedBy: 'Bia', magnet: `magnet:?xt=urn:btih:${D}&dn=Avulso${tr('novo')}`, createdAt: now, updatedAt: now },
    });
    await t.db.torrentFile.create({ data: { torrentId: other.id, fileIndex: 0, path: 'Avulso/F.mkv', size: 777n, kind: 'video', chosen: 1, createdAt: now } });
    const single = await seedMovie(t.db, { name: 'Único' });
    await t.db.source.update({ where: { id: single.sourceId }, data: { size: 777n } });
    await ref(D, keep);

    await backfillTorrentRefs(t.db, t.dataDir, fakeLog().log);
    expect(await t.db.sourceTorrent.count()).toBe(2); // as duas passaram pelo upsertRef
    const refs = await t.db.torrentRef.findMany({ orderBy: { infoHash: 'asc' } });
    expect(refs.map((r) => [r.infoHash, r.magnet])).toEqual([[A, fullA], [D, keep]]);
  });

  it('a marca não aparece na tela de configurações', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    await backfillTorrentRefs(t.db, t.dataDir, fakeLog().log);
    expect(await t.db.setting.count({ where: { key: BACKFILL_KEY } })).toBe(1);
    const res = await t.app.inject({ url: routes.listSettings.path, headers: t.actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(res.payload).not.toContain(BACKFILL_KEY);
  });
});
