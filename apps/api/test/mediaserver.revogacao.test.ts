// Quem perde a sessão perde o vídeo: todo caminho que encerra sessão manda a revogação ao servidor de mídia, a que não
// chega fica devida (o banco é a fila) e vai antes do próximo repasse, e um reinício do Go faz a API reenviar tudo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../src/auth/guard.js';
import { createSession, hashToken, revokeAccountSessions } from '../src/auth/sessions.js';
import { createMediaGate } from '../src/mediaserver/gate.js';
import { HOUR, linkExpiry, signToken, verifyToken } from '../src/mediaserver/token.js';
import { accountSession, TEST_PASSWORD, type TestSession } from './auth.helpers.js';
import { CHAVE, KEY_ID, mediaConfigFor, openMediaWorld, TTL, type MediaWorld } from './mediaserver.go-de-mentira.js';

type S = TestSession & { sessionId: number };
const agora = () => Math.floor(Date.now() / 1000);

let w: MediaWorld;
let s1: S;
let s2: S;
let chefe: TestSession;
let logs: string[];

async function novaSessao(accountId: number): Promise<S> {
  const { token } = await createSession(w.db, accountId, { ip: '127.0.0.1', userAgent: 'teste' });
  const { id } = await w.db.session.findUniqueOrThrow({ where: { tokenHash: hashToken(token) }, select: { id: true } });
  const cookie = `${SESSION_COOKIE}=${token}`;
  return { cookie, headers: { cookie }, accountId, sessionId: id };
}
const revogadaNoGo = (s: S) => w.go.revoked.has(String(s.sessionId));
const sair = (s: S) => w.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s.headers });
/** um link de pedaço assinado para a sessão (pelo detalhe do vídeo, como o player pede) */
async function linkDe(s: TestSession): Promise<{ thumbs: string; master: string }> {
  const d = (await w.app.inject({ url: `/api/v1/playables/${w.playableId}`, headers: s.headers })).json();
  return { thumbs: `${w.base}${d.sources[0].thumbsUrl}`, master: d.sources[0].masterUrl };
}
/** o mesmo link pedido direto ao Go, sem passar pela API */
const direto = (url: string) => url.replace(w.base, w.go.url);
async function status(url: string): Promise<number> {
  const r = await fetch(url);
  await r.body?.cancel();
  return r.status;
}
/** a ordem do que o Go recebeu: saude, revogar, s (a sonda da mesma pasta fica de fora) */
const ordem = () =>
  w.go.requests.filter((r) => !r.path.includes('/sonda/')).map((r) => (r.path === '/controle/saude' ? 'saude' : r.path === '/controle/revogar' ? 'revogar' : r.path.startsWith('/s/') ? 's' : 'outro'));

beforeEach(async () => {
  logs = [];
  w = await openMediaWorld({ logStream: { write: (m) => void logs.push(m) } });
  s1 = w.session;
  s2 = await novaSessao(s1.accountId);
  chefe = await accountSession(w.app, w.db, { username: 'chefe', displayName: 'Chefe' });
});
afterEach(async () => {
  await w.close();
});

describe('revogação no servidor de mídia quando a sessão acaba', () => {
  it('sair revoga no Go a sessão de quem saiu, até a maior validade de um link emitido agora (linkExpiry) mais uma hora de folga', async () => {
    const antes = agora();
    expect((await sair(s1)).statusCode).toBe(204);
    const ate = w.go.revoked.get(String(s1.sessionId))!;
    expect(ate).toBeGreaterThanOrEqual(linkExpiry(antes, TTL) + HOUR);
    expect(ate).toBeLessThanOrEqual(linkExpiry(agora(), TTL) + HOUR);
    expect(revogadaNoGo(s2)).toBe(false);
  });

  it('encerrar um aparelho pela própria conta, pelo admin e todas as sessões da conta pelo admin revoga cada uma', async () => {
    expect((await w.app.inject({ method: 'DELETE', url: `/api/v1/auth/sessions/${s2.sessionId}`, headers: s1.headers })).statusCode).toBe(200);
    expect([revogadaNoGo(s2), revogadaNoGo(s1)]).toEqual([true, false]);
    const s3 = await novaSessao(s1.accountId);
    expect((await w.app.inject({ method: 'DELETE', url: `/api/v1/sessions/${s3.sessionId}`, headers: chefe.headers })).statusCode).toBe(200);
    expect([revogadaNoGo(s3), revogadaNoGo(s1)]).toEqual([true, false]);
    const s4 = await novaSessao(s1.accountId);
    expect((await w.app.inject({ method: 'DELETE', url: `/api/v1/accounts/${s1.accountId}/sessions`, headers: chefe.headers })).json()).toEqual({ count: 2 });
    expect([revogadaNoGo(s1), revogadaNoGo(s4)]).toEqual([true, true]);
  });

  it('desligar a conta revoga todas as sessões dela', async () => {
    const r = await w.app.inject({ method: 'PATCH', url: `/api/v1/accounts/${s1.accountId}`, headers: chefe.headers, payload: { disabled: true } });
    expect(r.statusCode).toBe(200);
    expect([revogadaNoGo(s1), revogadaNoGo(s2)]).toEqual([true, true]);
  });

  it('trocar a senha revoga as outras sessões e não a de quem trocou', async () => {
    const r = await w.app.inject({ method: 'POST', url: '/api/v1/auth/password', headers: s1.headers, payload: { current: TEST_PASSWORD, next: 'senha-nova-boa' } });
    expect(r.statusCode).toBe(200);
    expect([revogadaNoGo(s2), revogadaNoGo(s1)]).toEqual([true, false]);
  });

  it('repor a senha pelo admin e redefinir pelo link revogam', async () => {
    const r = await w.app.inject({ method: 'POST', url: `/api/v1/accounts/${s1.accountId}/password`, headers: chefe.headers, payload: { password: 'senha-reposta-boa' } });
    expect(r.statusCode).toBe(200);
    expect([revogadaNoGo(s1), revogadaNoGo(s2)]).toEqual([true, true]);
    const s3 = await novaSessao(s1.accountId);
    const { token } = (await w.app.inject({ method: 'POST', url: `/api/v1/accounts/${s1.accountId}/reset-link`, headers: chefe.headers })).json();
    expect((await w.app.inject({ method: 'POST', url: '/api/v1/auth/reset', payload: { token, password: 'senha-do-link-boa' } })).statusCode).toBe(200);
    expect(revogadaNoGo(s3)).toBe(true);
  });

  it('link de sessão revogada: o master dá 403 mesmo com o token ainda válido, e o pedaço, pelo Go, também', async () => {
    const l = await linkDe(s1);
    expect((await w.app.inject(l.master)).statusCode).toBe(200);
    await sair(s1);
    const m = await w.app.inject(l.master);
    expect(m.statusCode).toBe(403);
    expect(m.json().error.code).toBe('FORBIDDEN');
    expect(await status(l.thumbs)).toBe(403);
    // a sessão que nem existe mais (apagada ao vencer) também não abre o master
    const l2 = await linkDe(s2);
    await w.db.session.delete({ where: { id: s2.sessionId } });
    expect((await w.app.inject(l2.master)).statusCode).toBe(403);
  });

  it('o repasse da API recusa a sessão encerrada mesmo com o Go aceitando tudo', async () => {
    const l = await linkDe(s1);
    w.go.acceptAnyToken = true;
    expect(await status(l.thumbs)).toBe(200);
    await sair(s1);
    expect(await status(l.thumbs)).toBe(403);
  });

  it('link sem sessão não abre o master nem o pedaço pela API', async () => {
    w.go.acceptAnyToken = true;
    const t = signToken({ id: KEY_ID, secret: CHAVE }, { expiresAt: linkExpiry(agora(), TTL), prefix: `${w.playableId}/` });
    expect((await w.app.inject(`/api/v1/playables/${w.playableId}/master.m3u8?t=${t}`)).statusCode).toBe(403);
    const l = await linkDe(s1);
    expect(await status(l.thumbs)).toBe(200);
    expect(await status(l.thumbs.replace(/\/s\/[^/]+\//, `/s/${t}/`))).toBe(403);
  });

  it('o master recusa sessão vencida e conta desligada, mesmo sem a sessão ter sido encerrada', async () => {
    const l1 = await linkDe(s1);
    const l2 = await linkDe(s2);
    await w.db.session.update({ where: { id: s1.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await w.app.inject(l1.master)).statusCode).toBe(403);
    expect((await w.app.inject(l2.master)).statusCode).toBe(200);
    await w.db.account.update({ where: { id: s2.accountId }, data: { disabledAt: new Date() } });
    expect((await w.app.inject(l2.master)).statusCode).toBe(403);
  });

  it('sessão encerrada por outro processo (o admin:repor) chega ao Go e à API na conferência seguinte', async () => {
    const l = await linkDe(s1);
    await revokeAccountSessions(w.db, s1.accountId); // sem o portão, como o admin:repor
    await w.app.mediaGate.check();
    expect(revogadaNoGo(s1)).toBe(true);
    w.go.acceptAnyToken = true;
    expect(await status(l.thumbs)).toBe(403);
  });

  it('a lista de encerradas é do banco: um portão novo (a API reiniciada) recusa e reenvia na subida', async () => {
    const l = await linkDe(s1);
    await sair(s1);
    w.go.forget();
    const novo = createMediaGate({ config: mediaConfigFor(w.go), db: w.db, mediaDir: w.mediaDir, log: w.app.log });
    expect(await novo.check()).toBe('up');
    expect(revogadaNoGo(s1)).toBe(true);
    const [, , token = '', ...rel] = new URL(l.thumbs).pathname.split('/');
    expect(novo.links.verify(token, rel.join('/')).reason).toBe('revogado');
  });

  it('o Go reinicia e esquece: a API reenvia as revogações antes de repassar', async () => {
    const l = await linkDe(s1);
    const outro = await linkDe(s2);
    await sair(s1);
    w.go.forget();
    await w.app.mediaGate.check();
    expect(revogadaNoGo(s1)).toBe(true);
    expect(await status(outro.thumbs)).toBe(200); // um repasse de verdade, de outra sessão
    const o = ordem();
    expect(o.indexOf('revogar', o.lastIndexOf('saude'))).toBeGreaterThan(-1);
    expect(o.indexOf('revogar', o.lastIndexOf('saude'))).toBeLessThan(o.lastIndexOf('s'));
    expect(await status(l.thumbs)).toBe(403);
    expect(await status(direto(l.thumbs))).toBe(403);
  });

  it('arranque diferente com o tempo no ar contínuo também é reinício: reenvia', async () => {
    await sair(s1);
    w.go.arranque = 'b'.repeat(32);
    w.go.revoked.clear();
    await w.app.mediaGate.check();
    expect(revogadaNoGo(s1)).toBe(true);
  });

  it('revogação pedida com o Go fora: a pessoa sai, e a revogação vai quando ele volta, antes do primeiro repasse', async () => {
    const l = await linkDe(s1);
    const outro = await linkDe(s2);
    await w.go.stop();
    const r = await sair(s1);
    expect(r.statusCode).toBe(204);
    expect(String(r.headers['set-cookie'])).toContain(`${SESSION_COOKIE}=;`);
    expect((await w.db.session.findUniqueOrThrow({ where: { id: s1.sessionId } })).revokedAt).not.toBeNull();
    await w.go.start(); // novo: sem revogação nenhuma
    expect(await status(outro.thumbs)).toBe(200); // o primeiro repasse depois da volta
    expect(revogadaNoGo(s1)).toBe(true);
    const o = ordem();
    expect(o.lastIndexOf('revogar')).toBeLessThan(o.lastIndexOf('s'));
    expect(await status(l.thumbs)).toBe(403);
    expect(await status(direto(l.thumbs))).toBe(403);
  });

  it('desligar a conta com o Go fora: a conta fica desligada, e as revogações vão antes do primeiro repasse', async () => {
    const l = await linkDe(s2);
    await w.go.stop();
    const r = await w.app.inject({ method: 'PATCH', url: `/api/v1/accounts/${s1.accountId}`, headers: chefe.headers, payload: { disabled: true } });
    expect(r.statusCode).toBe(200);
    expect(await w.db.session.count({ where: { accountId: s1.accountId, revokedAt: null } })).toBe(0);
    await w.go.start();
    expect(await status(l.thumbs)).toBe(403);
    // o pedido acima parou na API; o próximo repasse (de quem segue com sessão) leva o Go a saber antes
    expect(await status((await linkDe(chefe)).thumbs)).toBe(200);
    expect([revogadaNoGo(s1), revogadaNoGo(s2)]).toEqual([true, true]);
    expect(await status(direto(l.thumbs))).toBe(403);
  });

  it('revogação mais velha que validade + 2 h (1 h de arredondamento e 1 h de folga) não é reenviada', async () => {
    await sair(s1);
    const velha = new Date((agora() - (TTL + 2 * 3600 + 60)) * 1000);
    await w.db.session.update({ where: { id: s2.sessionId }, data: { revokedAt: velha } });
    w.go.forget();
    await w.app.mediaGate.check();
    expect([revogadaNoGo(s1), revogadaNoGo(s2)]).toEqual([true, false]);
  });

  it('revogação dentro da janela cujo link já venceu não vai ao Go (que a recusaria) e não derruba o portão', async () => {
    await sair(s1);
    const horaCheia = Math.floor(agora() / 3600) * 3600;
    // linkExpiry(horaCheia - TTL - 1 h, TTL) + 1 h de folga = horaCheia: o prazo desta revogação venceu na última hora cheia
    await w.db.session.update({ where: { id: s2.sessionId }, data: { revokedAt: new Date((horaCheia - TTL - 3600) * 1000) } });
    w.go.forget();
    expect(await w.app.mediaGate.check()).toBe('up');
    expect([revogadaNoGo(s1), revogadaNoGo(s2)]).toEqual([true, false]);
  });

  it('revokeAccountSessions conta só as abertas e avisa com os ids delas', async () => {
    const s3 = await novaSessao(s1.accountId);
    await w.db.session.update({ where: { id: s3.sessionId }, data: { revokedAt: new Date() } });
    const visto: number[][] = [];
    expect(await revokeAccountSessions(w.db, s1.accountId, s1.sessionId, { revoke: async (ids) => void visto.push(ids) })).toBe(1);
    expect(visto).toEqual([[s2.sessionId]]);
  });

  it('a falha em revogar vai ao log sem o id da sessão nem o token', async () => {
    const token = s1.cookie.split('=')[1]!;
    await w.go.stop();
    logs.length = 0;
    await sair(s1);
    const linhas = logs.map((l) => JSON.parse(l) as Record<string, unknown>);
    const aviso = linhas.find((l) => typeof l.msg === 'string' && l.msg.includes('revogação'));
    expect(aviso).toBeDefined();
    expect(Object.keys(aviso!).sort()).toEqual(['hostname', 'kind', 'level', 'msg', 'pid', 'time']);
    expect(logs.join('\n')).not.toContain(token);
  });
});

describe('corridas da revogação', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const idas = () => w.go.requests.filter((r) => r.path === '/controle/revogar').length;

  it('a ida da revogação falha enquanto uma conferência em voo termina bem: o portão não fica up sem o Go saber, e ela chega na seguinte', async () => {
    const gate = w.app.mediaGate;
    let soltar!: () => void;
    const preso = new Promise<void>((r) => (soltar = r));
    let chegou!: () => void;
    const noGancho = new Promise<void>((r) => (chegou = r));
    let primeira = true;
    // o gancho da passagem para up segura a conferência depois do reenvio, como um Go lento no fim dela
    gate.onReconnect(async () => {
      if (!primeira) return;
      primeira = false;
      chegou();
      await preso;
    });
    gate.markDown();
    const emVoo = gate.check();
    await noGancho;
    w.go.failRevoke = true;
    expect((await sair(s1)).statusCode).toBe(204);
    w.go.failRevoke = false;
    soltar();
    expect(await emVoo).not.toBe('up');
    expect(revogadaNoGo(s1)).toBe(false);
    expect(await gate.check()).toBe('up');
    expect(revogadaNoGo(s1)).toBe(true);
  });

  it('revogação devida: uma tentativa por conferência, o portão não sobe antes de o Go confirmar, e confirmada não vai de novo', async () => {
    const gate = w.app.mediaGate;
    w.go.failRevoke = true;
    // direto no portão, sem o banco: só a lista de devidas a leva
    await gate.revoke([s2.sessionId]);
    const antes = idas();
    expect(await gate.check()).not.toBe('up');
    expect(idas()).toBe(antes + 1);
    expect(await gate.check()).not.toBe('up');
    expect(idas()).toBe(antes + 2);
    w.go.failRevoke = false;
    expect(await gate.check()).toBe('up');
    expect(revogadaNoGo(s2)).toBe(true);
    const depois = idas();
    expect(await gate.check()).toBe('up');
    expect(idas()).toBe(depois);
  });

  it('revogação devida sai também na conferência sem reenvio geral (o portão em up)', async () => {
    const gate = w.app.mediaGate;
    const ida = w.go.holdNextRevoke();
    const revogando = gate.revoke([s2.sessionId]);
    await ida.chegou;
    expect(gate.state).toBe('up');
    expect(await gate.check()).toBe('up');
    expect(revogadaNoGo(s2)).toBe(true);
    ida.soltar(500);
    await revogando;
  });

  it('link assinado 1 s depois da revogação, na virada da hora, vence até o prazo dela', async () => {
    expect(TTL % HOUR).toBe(0);
    const T = (Math.floor(agora() / HOUR) + 1) * HOUR; // T + TTL cai na hora cheia: 1 s depois já é a hora seguinte
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T * 1000);
    await w.app.mediaGate.revoke([s1.sessionId]);
    const prazo = w.go.revoked.get(String(s1.sessionId))!;
    vi.setSystemTime((T + 1) * 1000);
    const token = w.app.mediaGate.links.forSession(s1.sessionId).token(w.playableId);
    const { e } = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8')) as { e: number };
    expect(e).toBe(T + TTL + HOUR);
    expect(e).toBeLessThanOrEqual(prazo);
    // no último segundo do link o conferidor do Go ainda o recusa
    expect(verifyToken(token, `${w.playableId}/x`, [{ id: KEY_ID, secret: CHAVE }], { now: e - 1, revoked: w.go.revoked }).reason).toBe('revogado');
  });

  it('encerrada antes de validade + 1 h, com o prazo (folga incluída) ainda por vir: o Go reiniciado a recebe', async () => {
    const horaCheia = Math.floor(agora() / HOUR) * HOUR;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime((horaCheia + 1800) * 1000);
    // mais velha que agora - TTL - 1 h; linkExpiry dela = horaCheia, e o prazo com a folga, horaCheia + 1 h
    await w.db.session.update({ where: { id: s2.sessionId }, data: { revokedAt: new Date((horaCheia + 1 - TTL - HOUR) * 1000) } });
    w.go.forget();
    expect(await w.app.mediaGate.check()).toBe('up');
    expect(w.go.revoked.get(String(s2.sessionId))).toBe(horaCheia + HOUR);
  });
});
