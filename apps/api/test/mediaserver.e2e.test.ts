// Ponta a ponta contra o binário de verdade do servidor de mídia: compila apps/media, sobe em portas efêmeras de
// 127.0.0.1 com segredos gerados agora e confere que o Go aceita o que token.ts assina e obedece ao control.ts.
// Sem `go` no PATH, pula com aviso.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type AddressInfo } from 'node:net';
import { createMediaControl } from '../src/mediaserver/control.js';
import { PROXY_LIMITS } from '../src/mediaserver/proxy.js';
import { linkExpiry, signToken, type SigningKey } from '../src/mediaserver/token.js';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../src/db/index.js';
import { accountSession, makeAuthApp } from './auth.helpers.js';

const temGo = !spawnSync('go', ['version']).error;
if (!temGo) console.warn('mediaserver.e2e: `go` não está no PATH; o teste de ponta a ponta com o servidor de mídia foi pulado');

const dirMedia = fileURLToPath(new URL('../../media', import.meta.url));
const chave: SigningKey = { id: 'e2e', secret: randomBytes(32).toString('hex') };
const tokenControle = randomBytes(32).toString('hex');
const pedaco = randomBytes(200 * 1024);

let tmp = '';
let binario = '';
let proc: ChildProcess | undefined;
let publico = '';
let controle = '';

const agora = () => Math.floor(Date.now() / 1000);
const link = (token: string, caminho: string) => `http://${publico}/s/${token}/${caminho}`;
/** status do pedido, descartando o corpo para soltar a conexão */
async function status(url: string): Promise<number> {
  const res = await fetch(url);
  await res.body?.cancel();
  return res.status;
}
const assinar = (session: string, expiresAt = linkExpiry(agora(), 3600)) => signToken(chave, { expiresAt, prefix: '12/', session });
/** id de uma sessão de verdade numa conta nova: o repasse da API recusa a sessão que o banco não conhece */
async function sessaoNova(app: FastifyInstance, db: Db): Promise<number> {
  const { accountId } = await accountSession(app, db);
  return (await db.session.findFirstOrThrow({ where: { accountId }, select: { id: true } })).id;
}

/** espera a linha de log "servidor no ar" do Go, que traz os endereços reais */
function esperarSubida(p: ChildProcess): Promise<{ publico: string; controle: string }> {
  return new Promise((resolve, reject) => {
    let saida = '';
    const prazo = setTimeout(() => reject(new Error(`o servidor de mídia não subiu em 15 s: ${saida}`)), 15_000);
    p.stdout!.on('data', (c: Buffer) => {
      saida += c.toString('utf8');
      for (const linha of saida.split('\n')) {
        try {
          const l = JSON.parse(linha) as { msg?: string; publico?: string; controle?: string };
          if (l.msg === 'servidor no ar') {
            clearTimeout(prazo);
            resolve({ publico: l.publico!, controle: l.controle! });
          }
        } catch {
          // linha incompleta ou não JSON
        }
      }
    });
    p.stderr!.on('data', (c: Buffer) => (saida += c.toString('utf8')));
    p.on('exit', (code) => {
      clearTimeout(prazo);
      reject(new Error(`o servidor de mídia saiu com ${code} antes de subir: ${saida}`));
    });
  });
}

/** sobe o binário nos endereços dados (127.0.0.1:0 = porta efêmera) e espera o "servidor no ar" */
async function subirGo(listen: string, controlListen: string, extra: Record<string, string> = {}): Promise<void> {
  // ambiente limpo de MEDIA_* de fora; cwd sem .env, então o Go lê só o que vai aqui
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MEDIA_')));
  proc = spawn(binario, [], {
    cwd: tmp,
    env: {
      ...env,
      MEDIA_DIR: path.join(tmp, 'media'),
      MEDIA_LISTEN: listen,
      MEDIA_CONTROL_LISTEN: controlListen,
      MEDIA_SIGNING_KEY: chave.secret,
      MEDIA_SIGNING_KEY_ID: chave.id,
      MEDIA_CONTROL_TOKEN: tokenControle,
      MEDIA_SHUTDOWN_TIMEOUT: '2s',
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ publico, controle } = await esperarSubida(proc));
}

async function matarGo(): Promise<void> {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const saiu = new Promise((r) => proc!.once('exit', r));
    proc.kill();
    await saiu;
  }
}

describe.skipIf(!temGo)('servidor de mídia de verdade: token.ts e control.ts contra o binário Go', () => {
  beforeAll(async () => {
    tmp = mkdtempSync(path.join(tmpdir(), 'fc-midia-e2e-'));
    binario = path.join(tmp, process.platform === 'win32' ? 'friend-cine-media.exe' : 'friend-cine-media');
    const build = spawnSync('go', ['build', '-o', binario, './cmd/friend-cine-media'], {
      cwd: dirMedia,
      env: { ...process.env, CGO_ENABLED: '0' },
      encoding: 'utf8',
      timeout: 180_000,
    });
    if (build.status !== 0) throw new Error(`go build falhou: ${build.stderr}`);

    // tmp/media: a mesma pasta que a API (DATA_DIR = tmp) usa, para a sonda do portão passar
    const midia = path.join(tmp, 'media');
    mkdirSync(path.join(midia, '12', 'hls'), { recursive: true });
    writeFileSync(path.join(midia, '12', 'hls', 'seg-00001.m4s'), pedaco);
    await subirGo('127.0.0.1:0', '127.0.0.1:0');
  }, 200_000);

  afterAll(async () => {
    await matarGo();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it('link assinado pelo token.ts: 200 com os bytes do arquivo', async () => {
    const res = await fetch(link(assinar('sessao-a'), '12/hls/seg-00001.m4s'));
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(pedaco)).toBe(true);
  });

  it('adulterado (um byte da assinatura trocado): 403 com o corpo fixo', async () => {
    const [carga, assin] = assinar('sessao-a').split('.') as [string, string];
    const b = Buffer.from(assin, 'base64url');
    b[0] = b[0]! ^ 1;
    const res = await fetch(link(`${carga}.${b.toString('base64url')}`, '12/hls/seg-00001.m4s'));
    expect(res.status).toBe(403);
    expect(await res.text()).toBe('proibido\n');
  });

  it('vencido: 403', async () => {
    expect(await status(link(assinar('sessao-a', agora() - 1), '12/hls/seg-00001.m4s'))).toBe(403);
    expect(await status(link(assinar('sessao-a', agora() + 60), '12/hls/seg-00001.m4s'))).toBe(200);
  });

  it('saúde pelo control.ts: o Go lista o id da chave que a API usa e enxerga a pasta', async () => {
    const s = await createMediaControl({ controlUrl: `http://${controle}`, controlToken: tokenControle }).health();
    expect(s.keyIds).toEqual(['e2e']);
    expect(s.mediaAccessible).toBe(true);
  });

  it('revogação mandada pelo control.ts: a sessão revogada passa a dar 403 e outra sessão continua 200', async () => {
    const ctl = createMediaControl({ controlUrl: `http://${controle}`, controlToken: tokenControle });
    const revogada = link(assinar('sessao-revogada'), '12/hls/seg-00001.m4s');
    const outra = link(assinar('sessao-outra'), '12/hls/seg-00001.m4s');
    expect(await status(revogada)).toBe(200);
    await ctl.revoke('sessao-revogada', agora() + 7 * 3600);
    expect(await status(revogada)).toBe(403);
    expect(await status(outra)).toBe(200);
  });

  it('pela API: o portão fica up (com a sonda da mesma pasta) e o repasse entrega o arquivo e o Range do Go', async () => {
    const { app, db } = await makeAuthApp({ DATA_DIR: tmp }, {
      media: { url: `http://${publico}`, controlUrl: `http://${controle}`, controlToken: tokenControle, signingKey: chave, linkTtlS: 21600, publicUrl: null },
    });
    try {
      await app.listen({ port: 0, host: '127.0.0.1' });
      expect(app.mediaGate.state).toBe('up');
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const sessao = await sessaoNova(app, db);
      const url = `${base}${app.mediaGate.links.forSession(sessao).url('12/hls/seg-00001.m4s')}`;
      const inteiro = await fetch(url);
      expect(inteiro.status).toBe(200);
      expect(Buffer.from(await inteiro.arrayBuffer()).equals(pedaco)).toBe(true);
      const parte = await fetch(url, { headers: { range: 'bytes=100-199' } });
      expect(parte.status).toBe(206);
      expect([parte.headers.get('content-range'), parte.headers.get('accept-ranges')]).toEqual([`bytes 100-199/${pedaco.length}`, 'bytes']);
      expect(Buffer.from(await parte.arrayBuffer()).equals(pedaco.subarray(100, 200))).toBe(true);
      const outro = await fetch(`${base}${app.mediaGate.links.forSession(sessao).url('13/hls/seg-00001.m4s')}`.replace('/13/', '/12/'));
      expect([outro.status, await outro.text()]).toEqual([403, 'proibido\n']);
    } finally {
      const closing = app.close();
      app.server.closeAllConnections();
      await closing;
    }
  });

  it('sair pela API revoga no Go de verdade; matar e subir o Go: a API reenvia a revogação e o link continua 403', async () => {
    const { app, db } = await makeAuthApp({ DATA_DIR: tmp }, {
      media: { url: `http://${publico}`, controlUrl: `http://${controle}`, controlToken: tokenControle, signingKey: chave, linkTtlS: 21600, publicUrl: null },
    });
    try {
      await app.listen({ port: 0, host: '127.0.0.1' });
      const s = await accountSession(app, db);
      const { id } = await db.session.findFirstOrThrow({ where: { accountId: s.accountId }, select: { id: true } });
      const caminho = app.mediaGate.links.forSession(id).url('12/hls/seg-00001.m4s');
      expect(await status(`http://${publico}${caminho}`)).toBe(200);

      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s.headers })).statusCode).toBe(204);
      expect(await status(`http://${publico}${caminho}`)).toBe(403);

      // o mesmo processo nas mesmas portas: a API continua apontando para lá
      const [p, c] = [publico, controle];
      await matarGo();
      await subirGo(p, c);
      expect([publico, controle]).toEqual([p, c]);
      // o Go novo esqueceu (prova de que o 403 de depois vem do reenvio)
      expect(await status(`http://${publico}${caminho}`)).toBe(200);
      expect(await app.mediaGate.check()).toBe('up');
      expect(await status(`http://${publico}${caminho}`)).toBe(403);
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      expect(await status(`${base}${caminho}`)).toBe(403);
    } finally {
      const closing = app.close();
      app.server.closeAllConnections();
      await closing;
    }
  });

  it('Go com limite de 5 conexões: uma sessão que prende conexões recebe 429, outra sessão toca e o portão continua up', async () => {
    writeFileSync(path.join(tmp, 'media', '12', 'hls', 'grande.m4s'), Buffer.alloc(32 * 1024 * 1024, 7));
    await matarGo();
    await subirGo('127.0.0.1:0', '127.0.0.1:0', { MEDIA_MAX_CONN_POR_IP: '5' });
    // 2 por sessão: as presas, o pedido honesto e a sonda do portão cabem nas 5 do Go
    PROXY_LIMITS.perSession = 2;
    const { app, db } = await makeAuthApp({ DATA_DIR: tmp }, {
      media: { url: `http://${publico}`, controlUrl: `http://${controle}`, controlToken: tokenControle, signingKey: chave, linkTtlS: 21600, publicUrl: null },
    });
    const presos: ReturnType<typeof connect>[] = [];
    try {
      await app.listen({ port: 0, host: '127.0.0.1' });
      expect(app.mediaGate.state).toBe('up');
      const port = (app.server.address() as AddressInfo).port;
      const alvo = app.mediaGate.links.forSession(await sessaoNova(app, db)).url('12/hls/grande.m4s');
      // pedem o arquivo grande e nunca leem além da linha de status
      const status = Array.from({ length: 10 }, () => {
        const s = connect(port, '127.0.0.1', () => s.write(`GET ${alvo} HTTP/1.1\r\nHost: x\r\n\r\n`));
        s.on('error', () => undefined);
        presos.push(s);
        return new Promise<string>((resolve) => {
          s.once('readable', () => resolve(String(s.read(12) ?? '').slice(9, 12)));
          s.once('close', () => resolve('fechou'));
        });
      });
      const st = await Promise.all(status);
      expect([st.filter((x) => x === '200').length, st.filter((x) => x === '429').length]).toEqual([2, 8]);
      const honesto = await fetch(`http://127.0.0.1:${port}${app.mediaGate.links.forSession(await sessaoNova(app, db)).url('12/hls/seg-00001.m4s')}`, { headers: { range: 'bytes=0-9' } });
      expect(honesto.status).toBe(206);
      expect(Buffer.from(await honesto.arrayBuffer()).equals(pedaco.subarray(0, 10))).toBe(true);
      expect(app.mediaGate.state).toBe('up');
    } finally {
      for (const s of presos) s.destroy();
      PROXY_LIMITS.perSession = 16;
      const closing = app.close();
      app.server.closeAllConnections();
      await closing;
    }
  }, 30_000);
});
