import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeAuthApp } from './auth.helpers.js';
import { CHAVE, KEY_ID, mediaConfigFor, openMediaWorld, SEGREDO_CONTROLE, startFakeGo, type FakeGo, type MediaWorld } from './mediaserver.go-de-mentira.js';

const abertos: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of abertos.splice(0).reverse()) await f();
});

/** app base (sem a mídia montada) com o Go de mentira servindo `goDir` ou a pasta de mídia da própria API */
async function gateApp(o: { goDir?: string; media?: boolean } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fc-portao-'));
  abertos.push(async () => rmSync(dataDir, { recursive: true, force: true }));
  const mediaDir = path.join(dataDir, 'media');
  mkdirSync(mediaDir, { recursive: true });
  const go = await startFakeGo({ keyId: KEY_ID, key: CHAVE, dir: o.goDir ?? mediaDir, controlSecret: SEGREDO_CONTROLE });
  abertos.push(() => go.stop().catch(() => undefined));
  const { app } = await makeAuthApp({ DATA_DIR: dataDir }, { media: o.media === false ? null : mediaConfigFor(go) });
  abertos.push(() => app.close());
  return { app, go };
}

describe('portão do servidor de mídia', () => {
  it('na subida: Go no ar, com a chave e a mesma pasta → up, e a saúde da API diz up', async () => {
    const w: MediaWorld = await openMediaWorld();
    abertos.push(() => w.close());
    expect(w.app.mediaGate.state).toBe('up');
    const h = (await w.app.inject('/api/v1/health')).json();
    expect(h.mediaServer).toBe('up');
    // a sonda passou pelo Go e saiu da pasta
    expect(w.go.requests.some((r) => /^\/s\/[^/]+\/sonda\/[0-9a-f-]+\.vtt$/.test(r.path))).toBe(true);
    expect(readdirSync(path.join(w.mediaDir, 'sonda'))).toEqual([]);
  });

  it('chave com outro id → key_mismatch, e o vídeo responde 503', async () => {
    const w = await openMediaWorld({});
    abertos.push(() => w.close());
    w.go.keys = ['9'];
    w.app.mediaGate.markDown();
    expect(await w.app.mediaGate.check()).toBe('key_mismatch');
    // o token vale para a API (a chave dela): o Go de outra chave é que está fora; token inválido dá 403 antes de olhar o portão
    const d = (await w.app.inject({ url: `/api/v1/playables/${w.playableId}`, headers: w.session.headers })).json();
    const r = await fetch(`${w.base}${d.sources[0].thumbsUrl}`);
    expect(r.status).toBe(503);
    expect((await w.app.inject('/api/v1/health')).json().mediaServer).toBe('key_mismatch');
  });

  it('Go noutra pasta → dir_mismatch', async () => {
    const outra = mkdtempSync(path.join(tmpdir(), 'fc-midia-outra-'));
    abertos.push(async () => rmSync(outra, { recursive: true, force: true }));
    const { app } = await gateApp({ goDir: outra });
    await app.ready();
    expect(app.mediaGate.state).toBe('dir_mismatch');
  });

  it('sem configuração → unconfigured, e nenhum pedido ao controle', async () => {
    const { app, go } = await gateApp({ media: false });
    await app.ready();
    expect(await app.mediaGate.check()).toBe('unconfigured');
    expect(await app.mediaGate.ensureUp()).toBe(false);
    expect((await app.inject('/api/v1/health')).json().mediaServer).toBe('unconfigured');
    expect(go.requests).toEqual([]);
  });

  it('Go cai: o repasse dá 503 e marca down; volta: o próximo pedido confere a saúde antes de repassar e passa', async () => {
    const w = await openMediaWorld();
    abertos.push(() => w.close());
    const go: FakeGo = w.go;
    const d = (await w.app.inject({ url: `/api/v1/playables/${w.playableId}`, headers: w.session.headers })).json();
    const seg = `${w.base}${d.sources[0].thumbsUrl}`;
    expect((await fetch(seg)).status).toBe(200);
    await go.stop();
    expect((await fetch(seg)).status).toBe(503);
    expect(w.app.mediaGate.state).toBe('down');
    await go.start();
    expect((await fetch(seg)).status).toBe(200);
    expect(w.app.mediaGate.state).toBe('up');
    // a sonda da mesma pasta roda entre os dois (passagem para up com o Go local)
    const ordem = go.requests.filter((r) => !r.path.includes('/sonda/')).map((r) => (r.path.startsWith('/controle/saude') ? 'saude' : r.path.startsWith('/s/') ? 's' : 'outro'));
    expect(ordem.slice(-2)).toEqual(['saude', 's']);
  });

  it('pedidos simultâneos com o portão fora de up esperam a mesma conferência', async () => {
    const w = await openMediaWorld();
    abertos.push(() => w.close());
    w.app.mediaGate.markDown();
    const antes = w.go.requests.filter((r) => r.path === '/controle/saude').length;
    const oks = await Promise.all([1, 2, 3, 4].map(() => w.app.mediaGate.ensureUp()));
    expect(oks).toEqual([true, true, true, true]);
    expect(w.go.requests.filter((r) => r.path === '/controle/saude').length).toBe(antes + 1);
  });

  it('o reenvio registrado roda a cada passagem para up, antes de o estado virar up', async () => {
    const w = await openMediaWorld();
    abertos.push(() => w.close());
    const vistos: string[] = [];
    w.app.mediaGate.onReconnect(async () => void vistos.push(w.app.mediaGate.state));
    w.app.mediaGate.markDown();
    await w.app.mediaGate.check();
    await w.app.mediaGate.check(); // já up: não chama de novo
    expect(vistos).toEqual(['down']);
  });
});
