import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTorrentService } from '../../src/torrent/service.js';
import { createTransmissionEngine } from '../../src/torrent/transmission.js';
import { closeApps, makeApp } from '../catalog/helpers.js';
import { FakeTransmission } from './fake-transmission.js';

// O serviço de verdade falando com o cliente Transmission de verdade, contra o servidor HTTP falso.

const HASH = 'a'.repeat(40);
const ME = 'Ana';
let fakes: FakeTransmission[] = [];
afterEach(async () => {
  await closeApps();
  await Promise.all(fakes.map((f) => f.close()));
  fakes = [];
});

async function setup(state: string) {
  const t = await makeApp({ scanIntervalMs: 0 }, {});
  const f = await FakeTransmission.start();
  fakes.push(f);
  const deliver = vi.fn(async () => {});
  const svc = createTorrentService({
    db: t.db, dataDir: t.dataDir, engine: createTransmissionEngine({ url: f.url }), disk: t.app.disk, log: t.app.log, deliver, emit: () => {},
  });
  const now = new Date();
  const { id } = await t.db.torrent.create({
    data: { infoHash: HASH, name: 'Filme', origin: 'file', state, chosenSize: 1000n, addedBy: ME, createdAt: now, updatedAt: now },
  });
  const engineSays = (t2: Record<string, unknown>) =>
    f.respond('torrent-get', {
      torrents: [{
        hashString: HASH, name: 'Filme', status: 4, error: 0, errorString: '', leftUntilDone: 400, sizeWhenDone: 1000, metadataPercentComplete: 1,
        rateDownload: 10, peersConnected: 2, eta: 5,
        files: [{ name: 'Filme/Filme.mkv', length: 1000, bytesCompleted: 600 }], fileStats: [{ wanted: true }], ...t2,
      }],
    });
  const stateOf = async () => (await t.db.torrent.findUniqueOrThrow({ where: { id } })).state;
  return { ...t, id, f, svc, deliver, engineSays, stateOf };
}

describe('serviço com o cliente Transmission', () => {
  it('torrent parado pelo motor ao concluir (ratio-limit 0: status 0, nada a baixar) vai a delivering e a entrega é chamada', async () => {
    const s = await setup('downloading');
    s.engineSays({ status: 0, leftUntilDone: 0, sizeWhenDone: 1000, files: [{ name: 'Filme/Filme.mkv', length: 1000, bytesCompleted: 1000 }] });
    await s.svc.tick();
    expect(await s.stateOf()).toBe('delivering');
    expect(s.deliver).toHaveBeenCalledTimes(1);
    expect(s.deliver).toHaveBeenCalledWith(s.id);
  });

  it('paused no banco e concluído no motor: entrega (determinístico, sem relógio)', async () => {
    const s = await setup('paused');
    s.engineSays({ status: 0, leftUntilDone: 0, sizeWhenDone: 1000, files: [{ name: 'Filme/Filme.mkv', length: 1000, bytesCompleted: 1000 }] });
    await s.svc.tick();
    expect(await s.stateOf()).toBe('delivering');
    expect(s.deliver).toHaveBeenCalledWith(s.id);
  });

  it('aviso de rastreador (error 1) com o torrent baixando: segue downloading, não vira failed', async () => {
    const s = await setup('downloading');
    s.engineSays({ status: 4, error: 1, errorString: 'Tracker gave a warning: visite http://golpe.example' });
    await s.svc.tick();
    const row = await s.db.torrent.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.state).toBe('downloading');
    expect(row.error).toBeNull();
    expect(Number(row.downloaded)).toBe(600);
  });

  it('resposta torta de um torrent não aborta a passada: o seguinte da lista é atualizado', async () => {
    const s = await setup('metadata'); // o primeiro: metadados chegam com nome, tamanho e bytes tortos
    const other = 'b'.repeat(40);
    const now = new Date();
    const { id: second } = await s.db.torrent.create({
      data: { infoHash: other, name: 'Outro', origin: 'file', state: 'downloading', chosenSize: 1000n, addedBy: ME, createdAt: now, updatedAt: now },
    });
    const torta = [
      { name: 7, length: 100, bytesCompleted: 1 },
      { name: 'Filme/b.mkv', length: 'x', bytesCompleted: 1 },
      { name: 'Filme/c.mkv', length: 1.5 },
    ];
    const bom = {
      hashString: other, name: 'Outro', status: 4, error: 0, errorString: '', leftUntilDone: 400, sizeWhenDone: 1000, metadataPercentComplete: 1,
      files: [{ name: 'Outro/o.mkv', length: 1000, bytesCompleted: 600 }], fileStats: [{ wanted: true }],
    };
    s.f.respond('torrent-get', {
      torrents: [
        { hashString: HASH, name: 'Filme', status: 4, error: 0, errorString: '', leftUntilDone: 400, metadataPercentComplete: 1, files: torta, fileStats: torta.map(() => ({ wanted: true })) },
        bom,
      ],
    });
    await s.svc.tick();
    const next = await s.db.torrent.findUniqueOrThrow({ where: { id: second } });
    expect(next.state).toBe('downloading');
    expect(Number(next.downloaded)).toBe(600);
    const first = await s.db.torrent.findUniqueOrThrow({ where: { id: s.id }, include: { files: true } });
    expect(first.state).toBe('choosing');
    expect(first.files).toHaveLength(3);
    expect(first.files.find((f) => f.fileIndex === 0)).toMatchObject({ path: '', lockedReason: 'Nome de arquivo inválido' }); // nome que não é texto: travado
    expect(first.files.find((f) => f.fileIndex === 2)!.size).toBe(0n); // tamanho torto vira 0
  });
});
