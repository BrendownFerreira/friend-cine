import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createMediaControl, MediaControlError, mediaRestarted, type MediaHealth } from '../src/mediaserver/control.js';

const segredo = 'token-de-controle-de-teste-'.padEnd(64, 'x');
const ARRANQUE = '9f3c'.padEnd(32, '0');
const saudeGo = { versao: 'v1.2.3', no_ar_segundos: 125, arranque: ARRANQUE, disco_livre_bytes: 1_000_000, midia_acessivel: true, chaves: ['2', '1'] };

interface Pedido {
  method: string;
  url: string;
  auth: string | undefined;
  type: string | undefined;
  body: string;
}

let server: Server | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((r) => server?.close(r) ?? r(undefined));
  server = undefined;
});

/** servidor de mentira em porta efêmera: grava o pedido e responde com `responder` */
async function fake(responder: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ url: string; pedidos: Pedido[] }> {
  const pedidos: Pedido[] = [];
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      pedidos.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, type: req.headers['content-type'], body });
      responder(req, res);
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, pedidos };
}

const json = (res: ServerResponse, status: number, corpo: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo));
};

async function erroDe(p: Promise<unknown>): Promise<MediaControlError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(MediaControlError);
    expect(inspect(e)).not.toContain(segredo);
    return e as MediaControlError;
  }
  throw new Error('não lançou');
}

describe('cliente do canal de controle do servidor de mídia', () => {
  it('saúde: GET /controle/saude com o Bearer; traduz o corpo e estima o início pelo relógio injetado', async () => {
    const { url, pedidos } = await fake((_q, r) => json(r, 200, saudeGo));
    const ctl = createMediaControl({ controlUrl: url, controlToken: segredo }, { now: () => 10_000 });
    expect(await ctl.health()).toEqual({
      version: 'v1.2.3',
      uptimeS: 125,
      startedAtS: 10_000 - 125,
      bootId: ARRANQUE,
      diskFreeBytes: 1_000_000,
      mediaAccessible: true,
      keyIds: ['2', '1'],
    });
    expect(pedidos).toEqual([{ method: 'GET', url: '/controle/saude', auth: `Bearer ${segredo}`, type: undefined, body: '' }]);
  });

  it('saúde de um Go sem o campo arranque (versão anterior) é válida, com bootId nulo', async () => {
    const semArranque: Partial<typeof saudeGo> = { ...saudeGo };
    delete semArranque.arranque;
    const { url } = await fake((_q, r) => json(r, 200, semArranque));
    expect((await createMediaControl({ controlUrl: url, controlToken: segredo }).health()).bootId).toBeNull();
  });

  it('saúde com disco livre null (o Go não conseguiu medir) é válida', async () => {
    const { url } = await fake((_q, r) => json(r, 200, { ...saudeGo, disco_livre_bytes: null }));
    expect((await createMediaControl({ controlUrl: url, controlToken: segredo }).health()).diskFreeBytes).toBeNull();
  });

  it('instalar chaves: PUT /controle/chaves com atual e anterior (null quando não há), 204', async () => {
    const { url, pedidos } = await fake((_q, r) => r.writeHead(204).end());
    const ctl = createMediaControl({ controlUrl: url, controlToken: segredo });
    const nova = { id: '2', secret: 'n'.repeat(40) };
    const velha = { id: '1', secret: 'v'.repeat(40) };
    await ctl.installKeys(nova, velha);
    await ctl.installKeys(nova);
    expect(pedidos.map((p) => [p.method, p.url, p.auth, p.type, JSON.parse(p.body)])).toEqual([
      ['PUT', '/controle/chaves', `Bearer ${segredo}`, 'application/json', { atual: { id: '2', segredo: nova.secret }, anterior: { id: '1', segredo: velha.secret } }],
      ['PUT', '/controle/chaves', `Bearer ${segredo}`, 'application/json', { atual: { id: '2', segredo: nova.secret }, anterior: null }],
    ]);
  });

  it('revogar: POST /controle/revogar {sessao, ate}, 204', async () => {
    const { url, pedidos } = await fake((_q, r) => r.writeHead(204).end());
    await createMediaControl({ controlUrl: url, controlToken: segredo }).revoke('42', 1_796_821_200);
    expect(pedidos.map((p) => [p.method, p.url, p.auth, p.type, p.body])).toEqual([
      ['POST', '/controle/revogar', `Bearer ${segredo}`, 'application/json', '{"sessao":"42","ate":1796821200}'],
    ]);
  });

  it('401 vira nao_autorizado, outro 4xx vira recusado com o status; nenhum traz o segredo nem o corpo', async () => {
    const { url } = await fake((q, r) => {
      if (q.url === '/controle/saude') r.writeHead(401).end('não autorizado');
      else r.writeHead(400).end(`corpo inválido ${segredo}`);
    });
    const ctl = createMediaControl({ controlUrl: url, controlToken: segredo });
    expect(await erroDe(ctl.health())).toMatchObject({ kind: 'nao_autorizado', status: 401 });
    const e = await erroDe(ctl.revoke('1', 1));
    expect(e).toMatchObject({ kind: 'recusado', status: 400 });
    expect(e.message).not.toContain('corpo inválido');
  });

  it('5xx vira fora_do_ar', async () => {
    const { url } = await fake((_q, r) => r.writeHead(502).end());
    expect(await erroDe(createMediaControl({ controlUrl: url, controlToken: segredo }).health())).toMatchObject({ kind: 'fora_do_ar', status: 502 });
  });

  it('porta sem ninguém: fora_do_ar, sem o segredo', async () => {
    const { url } = await fake(() => undefined);
    await new Promise((r) => server!.close(r));
    server = undefined;
    expect((await erroDe(createMediaControl({ controlUrl: url, controlToken: segredo }).health())).kind).toBe('fora_do_ar');
  });

  it('servidor que não responde: fora_do_ar dentro do tempo limite', async () => {
    const { url } = await fake(() => undefined); // nunca responde
    const inicio = Date.now();
    const e = await erroDe(createMediaControl({ controlUrl: url, controlToken: segredo }, { timeoutMs: 150 }).health());
    expect(e.kind).toBe('fora_do_ar');
    expect(Date.now() - inicio).toBeLessThan(2000);
  });

  it('corpo de saúde fora do formato: resposta_invalida', async () => {
    for (const corpo of [{ ...saudeGo, no_ar_segundos: '125' }, { ...saudeGo, chaves: [1] }, { ...saudeGo, arranque: 7 }, { versao: 'v' }, 'texto']) {
      const { url } = await fake((_q, r) => json(r, 200, corpo));
      expect((await erroDe(createMediaControl({ controlUrl: url, controlToken: segredo }).health())).kind).toBe('resposta_invalida');
      server!.closeAllConnections();
      await new Promise((r) => server!.close(r));
      server = undefined;
    }
  });
});

describe('mediaRestarted', () => {
  const saude = (startedAtS: number, bootId: string | null = null): MediaHealth => ({
    version: 'v',
    uptimeS: 0,
    startedAtS,
    bootId,
    diskFreeBytes: null,
    mediaAccessible: true,
    keyIds: ['1'],
  });
  it('com o arranque nas duas leituras, ele decide: diferente é reinício mesmo com o tempo no ar contínuo', () => {
    expect(mediaRestarted(saude(1000, 'a'.repeat(32)), saude(1000, 'b'.repeat(32)))).toBe(true);
  });
  it('com o arranque igual nas duas leituras, não reiniciou mesmo que a estimativa ande', () => {
    expect(mediaRestarted(saude(1000, 'a'.repeat(32)), saude(5000, 'a'.repeat(32)))).toBe(false);
  });
  it('sem o arranque numa das leituras, vale a estimativa pelo tempo no ar', () => {
    expect(mediaRestarted(saude(1000), saude(5000, 'b'.repeat(32)))).toBe(true);
    expect(mediaRestarted(saude(1000, 'a'.repeat(32)), saude(1001))).toBe(false);
  });
  it('o início estimado andou mais de 2 s: reiniciou (o tempo no ar vem em segundos inteiros, daí a folga)', () => {
    expect(mediaRestarted(saude(1000), saude(1003))).toBe(true);
    expect(mediaRestarted(saude(1000), saude(5000))).toBe(true);
  });
  it('dentro da folga de 2 s, para frente ou para trás: o mesmo processo', () => {
    expect(mediaRestarted(saude(1000), saude(1000))).toBe(false);
    expect(mediaRestarted(saude(1000), saude(1002))).toBe(false);
    expect(mediaRestarted(saude(1000), saude(999))).toBe(false);
  });
});
