import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { EngineError } from '../../src/torrent/engine.js';
import { createTransmissionEngine } from '../../src/torrent/transmission.js';
import { FakeTransmission } from './fake-transmission.js';

const DOWN = 'Transmission indisponível';
const HASH = 'ABCDEF0123456789ABCDEF0123456789ABCDEF01';
const hash = HASH.toLowerCase();
const choice = { wanted: [0, 2], unwanted: [1] };

const at = <T>(list: T[], i: number): T => list[i] as T;
let fakes: FakeTransmission[] = [];
async function start(opts: { user?: string; password?: string } = {}) {
  const f = await FakeTransmission.start(opts);
  fakes.push(f);
  return f;
}
afterEach(async () => {
  await Promise.all(fakes.map((f) => f.close()));
  fakes = [];
});

async function failure(p: Promise<unknown>): Promise<EngineError> {
  const e = await p.then(
    () => null,
    (x) => x,
  );
  expect(e).toBeInstanceOf(EngineError);
  return e;
}

describe('handshake e autenticação', () => {
  it('409 com session id: repete uma vez com o id enviado pelo servidor', async () => {
    const f = await start();
    const engine = createTransmissionEngine({ url: f.url });
    await engine.pause(hash);
    expect(f.all).toHaveLength(2);
    expect(at(f.all, 0).headers['x-transmission-session-id']).toBeUndefined();
    expect(at(f.all, 1).headers['x-transmission-session-id']).toBe('sid-1');
    await engine.resume(hash); // reaproveita o id guardado, sem novo 409
    expect(f.all).toHaveLength(3);
    expect(at(f.all, 2).headers['x-transmission-session-id']).toBe('sid-1');
  });

  it('só uma repetição: segundo 409 em seguida é erro', async () => {
    const f = await start();
    f.alwaysConflict();
    const err = await failure(createTransmissionEngine({ url: f.url }).pause(hash));
    expect(err.message).toBe(DOWN);
    expect(f.all).toHaveLength(2);
  });

  it('duas chamadas simultâneas repetem cada uma com o id da própria resposta 409', async () => {
    const f = await start();
    f.holdHandshake(2);
    const engine = createTransmissionEngine({ url: f.url });
    await Promise.all([engine.pause(hash), engine.resume(hash)]);
    expect(f.issued).toEqual(['sid-1', 'sid-2']);
    const retries = f.calls.map((c) => c.headers['x-transmission-session-id']);
    expect(retries.sort()).toEqual(['sid-1', 'sid-2']);
    await engine.pause(hash); // o mais recente fica guardado
    expect(f.all).toHaveLength(5);
    expect(at(f.all, 4).headers['x-transmission-session-id']).toBe(at(f.all, 3).headers['x-transmission-session-id']);
  });

  it('manda Authorization Basic com usuário e senha, só quando há usuário', async () => {
    const f = await start({ user: 'dono', password: 'segredo123' });
    await createTransmissionEngine({ url: f.url, user: 'dono', password: 'segredo123' }).pause(hash);
    expect(at(f.calls, 0).headers.authorization).toBe(`Basic ${Buffer.from('dono:segredo123').toString('base64')}`);
    const g = await start();
    await createTransmissionEngine({ url: g.url }).pause(hash);
    expect(at(g.calls, 0).headers.authorization).toBeUndefined();
  });

  it('401 vira a mensagem fixa', async () => {
    const f = await start({ user: 'dono', password: 'segredo123' });
    const err = await failure(createTransmissionEngine({ url: f.url, user: 'dono', password: 'errada' }).pause(hash));
    expect(err.message).toBe('O Transmission recusou o usuário e a senha');
  });
});

describe('erro do motor não traz usuário nem senha', () => {
  const secrets = (f: FakeTransmission) => ['segredo123', 'dono', f.url, new URL(f.url).host];
  async function check(f: FakeTransmission, err: EngineError) {
    const seen = [err.message, String(err), JSON.stringify(err), err.stack ?? '', inspect(err)];
    for (const text of seen) for (const s of secrets(f)) expect(text).not.toContain(s);
  }
  const creds = { user: 'dono', password: 'segredo123' };

  it('401, 500, result recusado, recusa de conexão, timeout, redirecionamento', async () => {
    // 401
    let f = await start(creds);
    let err = await failure(createTransmissionEngine({ url: f.url, user: 'dono', password: 'errada' }).pause(hash));
    await check(f, err);
    // 500
    f = await start(creds);
    f.fail(500);
    err = await failure(createTransmissionEngine({ url: f.url, ...creds }).pause(hash));
    expect(err.message).toBe(DOWN);
    await check(f, err);
    // result: o texto do motor entra, mas sem URL nem credencial
    f = await start(creds);
    f.respondResult('torrent-stop', 'duplicate torrent');
    err = await failure(createTransmissionEngine({ url: f.url, ...creds }).pause(hash));
    expect(err.message).toBe('O Transmission recusou o pedido: duplicate torrent');
    await check(f, err);
    f.respondResult('torrent-stop', 'falhou em dono com segredo123 em http://x');
    err = await failure(createTransmissionEngine({ url: f.url, ...creds }).pause(hash));
    expect(err.message).toBe('O Transmission recusou o pedido: falhou em *** com *** em http://x');
    f.respondResult('torrent-stop', `veio de ${f.url}`);
    err = await failure(createTransmissionEngine({ url: f.url, ...creds }).pause(hash));
    expect(err.message).toBe('O Transmission recusou o pedido: veio de ***');
    // conexão recusada
    f = await start(creds);
    const url = f.url;
    await f.close();
    fakes = fakes.filter((x) => x !== f);
    err = await failure(createTransmissionEngine({ url, ...creds }).pause(hash));
    expect(err.message).toBe(DOWN);
    await check({ url } as FakeTransmission, err);
    // timeout
    f = await start(creds);
    f.hang();
    err = await failure(createTransmissionEngine({ url: f.url, ...creds, timeoutMs: 150 }).pause(hash));
    expect(err.message).toBe(DOWN);
    await check(f, err);
    // redirecionamento
    f = await start(creds);
    const other = await start();
    f.redirect(other.url);
    err = await failure(createTransmissionEngine({ url: f.url, ...creds }).pause(hash));
    expect(err.message).toBe(DOWN);
    expect(other.all).toHaveLength(0);
    await check(f, err);
  });

  it('result que repete usuário contido na senha não deixa metade da senha', async () => {
    const f = await start({ user: 'dono', password: 'dono123' });
    f.respondResult('torrent-stop', 'eco dono123 e dono');
    const err = await failure(createTransmissionEngine({ url: f.url, user: 'dono', password: 'dono123' }).pause(hash));
    expect(err.message).toBe('O Transmission recusou o pedido: eco *** e ***');
  });

  it('403 vira a mensagem fixa de acesso recusado', async () => {
    for (const status of [403]) {
      const f = await start({ user: 'dono', password: 'segredo123' });
      f.fail(status);
      const err = await failure(createTransmissionEngine({ url: f.url, user: 'dono', password: 'segredo123' }).pause(hash));
      expect(err.message).toBe('O Transmission recusou o acesso deste servidor');
      await check(f, err);
    }
  });

  it('resposta válida de 16 MiB passa e a de 16 MiB + 1 byte é cortada (sem esperar o prazo todo)', async () => {
    const MAX = 16 * 1024 * 1024;
    // JSON válido com enchimento: sem o limite, o corpo de 16 MiB + 1 seria aceito como sucesso
    const corpo = (bytes: number) => {
      const base = '{"result":"success","arguments":{},"pad":""}';
      return `${base.slice(0, -2)}${'x'.repeat(bytes - base.length)}"}`;
    };
    expect(Buffer.byteLength(corpo(MAX + 1))).toBe(MAX + 1);
    const f = await start();
    f.raw(corpo(MAX));
    await expect(createTransmissionEngine({ url: f.url, timeoutMs: 60_000 }).pause(hash)).resolves.toBeUndefined();
    const g = await start();
    g.raw(corpo(MAX + 1));
    const t0 = Date.now();
    const err = await failure(createTransmissionEngine({ url: g.url, timeoutMs: 60_000 }).pause(hash));
    expect(err.message).toBe(DOWN);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it('resposta que não é JSON, sem result ou acima de 16 MB vira indisponível', async () => {
    for (const body of ['<html>oi</html>', '{"arguments":{}}', 'x'.repeat(17 * 1024 * 1024)]) {
      const f = await start();
      f.raw(body);
      const err = await failure(createTransmissionEngine({ url: f.url }).pause(hash));
      expect(err.message).toBe(DOWN);
    }
  });
});

describe('corpos das chamadas', () => {
  it('fetchMetadata: torrent-add com o magnet e torrent-set de 1 KB/s; hash em minúsculas', async () => {
    const f = await start();
    f.respond('torrent-add', { 'torrent-added': { hashString: HASH } });
    const h = await createTransmissionEngine({ url: f.url }).fetchMetadata('magnet:?xt=urn:btih:x', '/dados/t');
    expect(h).toEqual({ hash, duplicate: false });
    expect(f.calls.map((c) => ({ method: c.method, arguments: c.arguments }))).toEqual([
      { method: 'torrent-add', arguments: { filename: 'magnet:?xt=urn:btih:x', 'download-dir': '/dados/t', paused: false } },
      { method: 'torrent-set', arguments: { ids: [hash], downloadLimited: true, downloadLimit: 1 } },
    ]);
  });

  it('torrent-set falha depois de torrent-added: remove o torrent com os dados e relança o erro original', async () => {
    const f = await start();
    f.respond('torrent-add', { 'torrent-added': { hashString: HASH } });
    f.respondResult('torrent-set', 'invalid argument');
    const err = await failure(createTransmissionEngine({ url: f.url }).fetchMetadata('magnet:?x', '/d'));
    expect(err.message).toBe('O Transmission recusou o pedido: invalid argument');
    expect(f.calls.map((c) => c.method)).toEqual(['torrent-add', 'torrent-set', 'torrent-remove']);
    expect(at(f.calls, 2).arguments).toEqual({ ids: [hash], 'delete-local-data': true });
  });

  it('fetchMetadata com torrent-duplicate: avisa o duplicado e não mexe no torrent que já estava lá (nem limite, nem remove)', async () => {
    const f = await start();
    f.respond('torrent-add', { 'torrent-duplicate': { hashString: HASH } });
    expect(await createTransmissionEngine({ url: f.url }).fetchMetadata('magnet:?x', '/d')).toEqual({ hash, duplicate: true });
    expect(f.calls.map((c) => c.method)).toEqual(['torrent-add']);
  });

  it('a limpeza que falha também não troca o erro original', async () => {
    const f = await start();
    f.respond('torrent-add', { 'torrent-added': { hashString: HASH } });
    f.respondResult('torrent-set', 'invalid argument');
    f.respondResult('torrent-remove', 'nao deu');
    const err = await failure(createTransmissionEngine({ url: f.url }).fetchMetadata('magnet:?x', '/d'));
    expect(err.message).toBe('O Transmission recusou o pedido: invalid argument');
  });

  it('addAndStart com torrent-duplicate: devolve o hash e avisa o duplicado', async () => {
    const f = await start();
    f.respond('torrent-add', { 'torrent-duplicate': { hashString: HASH } });
    expect(await createTransmissionEngine({ url: f.url }).addAndStart(Buffer.from('x'), '/d', choice)).toEqual({ hash, duplicate: true });
  });

  it('torrent-add sem torrent-added nem torrent-duplicate: indisponível', async () => {
    const f = await start();
    f.respond('torrent-add', {});
    expect((await failure(createTransmissionEngine({ url: f.url }).addAndStart(Buffer.from('x'), '/d', choice))).message).toBe(DOWN);
  });

  it('addAndStart: metainfo em base64 com a escolha de arquivos', async () => {
    const f = await start();
    f.respond('torrent-add', { 'torrent-added': { hashString: HASH } });
    const h = await createTransmissionEngine({ url: f.url }).addAndStart(Buffer.from('conteudo'), '/dados/t', choice);
    expect(h).toEqual({ hash, duplicate: false });
    expect(at(f.calls, 0).arguments).toEqual({
      metainfo: Buffer.from('conteudo').toString('base64'),
      'download-dir': '/dados/t',
      paused: false,
      'files-wanted': [0, 2],
      'files-unwanted': [1],
    });
  });

  it('startWanted: torrent-set sem limite e depois torrent-start', async () => {
    const f = await start();
    await createTransmissionEngine({ url: f.url }).startWanted(hash, choice);
    expect(f.calls.map((c) => ({ method: c.method, arguments: c.arguments }))).toEqual([
      { method: 'torrent-set', arguments: { ids: [hash], 'files-wanted': [0, 2], 'files-unwanted': [1], downloadLimited: false } },
      { method: 'torrent-start', arguments: { ids: [hash] } },
    ]);
  });

  it('pause, resume e remove', async () => {
    const f = await start();
    const e = createTransmissionEngine({ url: f.url });
    await e.pause(hash);
    await e.resume(hash);
    await e.remove(hash, false);
    await e.remove(hash, true);
    expect(f.calls.map((c) => ({ method: c.method, arguments: c.arguments }))).toEqual([
      { method: 'torrent-stop', arguments: { ids: [hash] } },
      { method: 'torrent-start', arguments: { ids: [hash] } },
      { method: 'torrent-remove', arguments: { ids: [hash], 'delete-local-data': false } },
      { method: 'torrent-remove', arguments: { ids: [hash], 'delete-local-data': true } },
    ]);
  });
});

describe('status', () => {
  const files = [
    { name: 'a/um.mkv', length: 100, bytesCompleted: 40 },
    { name: 'a/dois.srt', length: 10, bytesCompleted: 10 },
    { name: 'a/tres.mkv', length: 200, bytesCompleted: 60 },
  ];
  const stats = [{ wanted: true }, { wanted: false }, { wanted: true }];
  const base = {
    hashString: HASH, name: 'Filme', status: 4, error: 0, errorString: '', leftUntilDone: 5, sizeWhenDone: 1000, metadataPercentComplete: 1,
    rateDownload: 123, peersConnected: 7, eta: 30, files, fileStats: stats, downloadDir: '/dados/torrents/3',
  };

  async function get(t: Record<string, unknown>) {
    const f = await start();
    f.respond('torrent-get', { torrents: [{ ...base, ...t }] });
    const out = await createTransmissionEngine({ url: f.url }).status([hash]);
    expect(at(f.calls, 0)).toMatchObject({
      method: 'torrent-get',
      arguments: {
        ids: [hash],
        fields: ['hashString', 'name', 'status', 'error', 'errorString', 'leftUntilDone', 'sizeWhenDone', 'metadataPercentComplete', 'rateDownload', 'peersConnected', 'eta', 'files', 'fileStats', 'downloadDir'],
      },
    });
    return out[0]!;
  }

  it('baixando: arquivos, downloaded só dos escolhidos, taxa, pares e eta', async () => {
    expect(await get({})).toEqual({
      hash, name: 'Filme', state: 'downloading',
      files: [
        { index: 0, path: 'a/um.mkv', size: 100 },
        { index: 1, path: 'a/dois.srt', size: 10 },
        { index: 2, path: 'a/tres.mkv', size: 200 },
      ],
      downloaded: 100, rate: 123, peers: 7, etaSeconds: 30, error: null, downloadDir: '/dados/torrents/3',
    });
    expect((await get({ downloadDir: 7 })).downloadDir).toBeNull();
  });

  it('resposta torta do daemon é normalizada em vez de lançar: nome que não é texto, tamanho inválido, bytesCompleted ausente', async () => {
    const torta = [
      { name: 7, length: 100, bytesCompleted: 40 },
      { name: 'a/b.mkv', length: 'x', bytesCompleted: 40 },
      { name: 'a/c.mkv', length: 1.5, bytesCompleted: 40 },
      { name: 'a/d.mkv', length: -3, bytesCompleted: 40 },
      { name: 'a/e.mkv', length: 10 },
      { name: 'a/f.mkv', length: 10, bytesCompleted: 'x' },
      { name: 'a/g.mkv', length: 10, bytesCompleted: 2.5 },
      null,
    ];
    const s = await get({ files: torta, fileStats: torta.map(() => ({ wanted: true })) });
    expect(s.files).toEqual([
      { index: 0, path: '', size: 100 },
      { index: 1, path: 'a/b.mkv', size: 0 },
      { index: 2, path: 'a/c.mkv', size: 0 },
      { index: 3, path: 'a/d.mkv', size: 0 },
      { index: 4, path: 'a/e.mkv', size: 10 },
      { index: 5, path: 'a/f.mkv', size: 10 },
      { index: 6, path: 'a/g.mkv', size: 10 },
      { index: 7, path: '', size: 0 },
    ]);
    expect(Number.isSafeInteger(s.downloaded)).toBe(true);
    expect(s.downloaded).toBe(40 * 4 + 3); // 160 dos quatro primeiros + 2,5 arredondado; os inválidos valem 0
  });

  it('rate e peers que não são números finitos viram 0; fileStats ou files que não são lista, também', async () => {
    const s = await get({ rateDownload: 'x', peersConnected: null, files: 'x', fileStats: 7 });
    expect(s).toMatchObject({ rate: 0, peers: 0, files: [], downloaded: 0 });
  });

  it('eta negativa vira null', async () => {
    expect((await get({ eta: -1 })).etaSeconds).toBeNull();
  });

  it('eta 0 é 0, não null', async () => {
    expect((await get({ eta: 0 })).etaSeconds).toBe(0);
  });

  it('metadados incompletos com error ao mesmo tempo: vale metadata', async () => {
    const s = await get({ metadataPercentComplete: 0.4, error: 2, errorString: 'x', files: [], fileStats: [] });
    expect(s.state).toBe('metadata');
    expect(s.error).toBeNull();
  });

  it('metadados incompletos: metadata e files nulo', async () => {
    const s = await get({ metadataPercentComplete: 0.4, files: [], fileStats: [] });
    expect(s.state).toBe('metadata');
    expect(s.files).toBeNull();
  });

  it('erro do motor: error com errorString', async () => {
    const s = await get({ error: 3, errorString: 'sem espaço' });
    expect(s.state).toBe('error');
    expect(s.error).toBe('sem espaço');
  });

  it('erro local: o texto não leva caminho do servidor (POSIX nem Windows), mas guarda o resto', async () => {
    const s = await get({ error: 3, errorString: "Couldn't open '/opt/friend-cine/data/torrents/12/Filme.mkv': Permission denied" });
    expect(s.state).toBe('error');
    expect(s.error).not.toContain('/opt');
    expect(s.error).not.toContain('torrents/');
    expect(s.error).not.toContain('Filme.mkv');
    expect(s.error).toContain('Permission denied');
    const aberto = await get({ error: 3, errorString: 'Falha em /srv/dados/torrents/3/Meu Filme.mkv por Permission denied' });
    expect(aberto.error).not.toContain('/srv');
    expect(aberto.error).not.toContain('torrents');
    expect(aberto.error).toContain('Permission denied');
    for (const texto of ['No space left on D:\\friend-cine\\data\\x.mkv agora', 'No space left on D:/friend-cine/data/x.mkv agora']) {
      const win = await get({ error: 3, errorString: texto });
      expect(win.error).not.toContain('D:');
      expect(win.error).not.toContain('friend-cine');
      expect(win.error).toContain('No space left on');
    }
  });

  it.each([
    ['aspas duplas com apóstrofo no nome', 'Falha em "/opt/friend-cine/data/torrents/3/Ocean\'s Eleven.mkv" agora', 'Falha em … agora'],
    ['aspa que não fecha', 'Falha em "/opt/friend-cine/data/torrents/3/Meu Filme.mkv agora', 'Falha em …'],
    ['file://', 'Falha em file:///opt/friend-cine/data/torrents/3/a.mkv agora', 'Falha em file://… agora'],
    ['error:/', 'Falha error:/opt/friend-cine/data/torrents/3/a.mkv agora', 'Falha error:… agora'],
    ['strerror (caminho)', 'Permission denied (/opt/friend-cine/data/torrents/12/Meu Filme.mkv)', 'Permission denied (…)'],
  ])('erro local: caminho em %s não vaza', async (_formato, errorString, esperado) => {
    const { error } = await get({ error: 3, errorString });
    expect(error).toBe(esperado);
    expect(error).not.toContain('/opt');
    expect(error).not.toContain('torrents/');
  });

  it('erro local: texto sem caminho passa como está; sem texto vira a mensagem fixa', async () => {
    expect((await get({ error: 3, errorString: 'No space left on device' })).error).toBe('No space left on device');
    expect((await get({ error: 3, errorString: '' })).error).toBe('Erro no Transmission');
    expect((await get({ error: 3, errorString: "'/opt/a/b'" })).error).not.toBe('');
  });

  it('erro local: o texto tem no máximo 200 caracteres', async () => {
    const s = await get({ error: 3, errorString: 'x'.repeat(500) });
    expect(s.error).toHaveLength(200);
    // o corte vem depois da troca dos caminhos: um caminho comprido não deixa metade para trás
    const longo = await get({ error: 3, errorString: `${'y'.repeat(190)} /opt/friend-cine/data/torrents/12/Filme.mkv` });
    expect(longo.error).not.toContain('/opt');
    expect(longo.error!.length).toBeLessThanOrEqual(200);
  });

  it('status 0 pausado; 1, 2, 3 na fila; 4 baixando', async () => {
    expect((await get({ status: 0 })).state).toBe('paused');
    for (const status of [1, 2, 3]) expect((await get({ status })).state).toBe('queued');
    expect((await get({ status: 4 })).state).toBe('downloading');
  });

  it('status 0 sem nada a baixar e com arquivos marcados: o Transmission parou o torrent concluído (ratio-limit 0) → complete', async () => {
    expect((await get({ status: 0, leftUntilDone: 0, sizeWhenDone: 1000 })).state).toBe('complete');
  });

  it('status 0 sem nada a baixar porque nada está marcado (sizeWhenDone 0, ausente ou inválido) → paused', async () => {
    expect((await get({ status: 0, leftUntilDone: 0, sizeWhenDone: 0 })).state).toBe('paused');
    expect((await get({ status: 0, leftUntilDone: 0, sizeWhenDone: undefined })).state).toBe('paused');
    expect((await get({ status: 0, leftUntilDone: 0, sizeWhenDone: 'x' })).state).toBe('paused');
  });

  it('status 0 com o que baixar ainda → paused', async () => {
    expect((await get({ status: 0, leftUntilDone: 5, sizeWhenDone: 1000 })).state).toBe('paused');
  });

  it('error 1 e 2 são aviso e erro do rastreador: o torrent segue o status e não há erro', async () => {
    for (const error of [1, 2]) {
      const s = await get({ error, errorString: 'Tracker gave a warning', status: 4 });
      expect(s.state).toBe('downloading');
      expect(s.error).toBeNull();
    }
  });

  it('error 1 e 2 com status 0 e nada a baixar também seguem o status (complete)', async () => {
    expect((await get({ error: 2, status: 0, leftUntilDone: 0, sizeWhenDone: 1000 })).state).toBe('complete');
  });

  it('status 5 e 6: complete sem sobra, downloading com sobra', async () => {
    for (const status of [5, 6]) {
      expect((await get({ status, leftUntilDone: 0 })).state).toBe('complete');
      expect((await get({ status, leftUntilDone: 9 })).state).toBe('downloading');
    }
  });
});
