import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkExpiry, signToken } from '../src/mediaserver/token.js';
import { CHAVE, KEY_ID, mediaConfigFor, openMediaWorld, TTL, type MediaWorld } from './mediaserver.go-de-mentira.js';

const key = { id: KEY_ID, secret: CHAVE };
const agora = () => Math.floor(Date.now() / 1000);
const tokenDe = (url: string) => /\/s\/([^/]+)\//.exec(url)?.[1] ?? new URL(url, 'http://x').searchParams.get('t')!;

let w: MediaWorld;
let p: number;
let masterUrl: string;
let K: string;
let vencido: string;
let adulterado: string;
let outroVideo: string;

beforeAll(async () => {
  w = await openMediaWorld();
  p = w.playableId;
  const d = (await w.app.inject({ url: `/api/v1/playables/${p}`, headers: w.session.headers })).json();
  masterUrl = d.sources[0].masterUrl;
  K = tokenDe(masterUrl);
  vencido = signToken(key, { expiresAt: agora() - 1, prefix: `${p}/`, session: String(w.session.sessionId) });
  const [carga, assin] = K.split('.') as [string, string];
  adulterado = `${carga}.${assin[0] === 'A' ? 'B' : 'A'}${assin.slice(1)}`;
  outroVideo = signToken(key, { expiresAt: linkExpiry(agora(), TTL), prefix: `${p + 1}/`, session: String(w.session.sessionId) });
});
afterAll(async () => w?.close());

describe('master e links do detalhe com o Go de mentira', () => {
  it('detalhe do vídeo: 401 sem sessão; com sessão, master com ?t= e miniaturas, prévia e legendas assinadas para este vídeo', async () => {
    expect((await w.app.inject(`/api/v1/playables/${p}`)).statusCode).toBe(401);
    const d = (await w.app.inject({ url: `/api/v1/playables/${p}`, headers: w.session.headers })).json();
    expect(d.sources[0].masterUrl).toMatch(new RegExp(`^/api/v1/playables/${p}/master\\.m3u8\\?t=[A-Za-z0-9_.-]+$`));
    for (const u of [d.sources[0].thumbsUrl, d.sources[0].previewUrl, d.subtitleTracks[0].vttUrl, d.title.posterUrl]) expect(u).toMatch(new RegExp(`^/s/[^/]+/${p}/`));
    // um token só para o vídeo inteiro, o mesmo do master
    for (const u of [d.sources[0].thumbsUrl, d.subtitleTracks[0].vttUrl]) expect(tokenDe(u)).toBe(K);
  });

  it('com token e sem cookie, o master responde e cada linha aponta /s/<o mesmo token>/…', async () => {
    const r = await w.app.inject(masterUrl); // sem headers: é o pedido do Chromecast
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/vnd.apple.mpegurl');
    const linhas = r.body.split('\n').filter((l) => l.includes('URI="') || (l && !l.startsWith('#')));
    expect(linhas.length).toBe(3); // áudio, legenda e a versão
    for (const l of linhas) expect(l).toContain(`/s/${K}/${p}/`);
  });

  it('sem token, vencido, adulterado ou de outro vídeo: 403 e nada do master', async () => {
    for (const t of ['', vencido, adulterado, outroVideo]) {
      const r = await w.app.inject(`/api/v1/playables/${p}/master.m3u8${t ? `?t=${t}` : ''}`);
      expect(r.statusCode).toBe(403);
      expect(r.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'Link de vídeo inválido ou vencido' } });
      expect(r.body).not.toContain('#EXTM3U');
    }
    // dois t, ou t vazio, não valem
    for (const q of [`?t=${K}&t=${K}`, '?t='])
      expect((await w.app.inject(`/api/v1/playables/${p}/master.m3u8${q}`)).statusCode).toBe(403);
  });

  it('o token de um vídeo não abre o master do outro', async () => {
    const t = new Date();
    const outro = await w.db.title.create({ data: { kind: 'movie', name: 'Outro', nameFold: 'outro', createdAt: t, updatedAt: t } });
    const { id: q } = await w.db.playable.create({ data: { titleId: outro.id, createdAt: t, updatedAt: t } });
    expect((await w.app.inject(`/api/v1/playables/${q}/master.m3u8?t=${K}`)).statusCode).toBe(403);
    expect((await w.app.inject(`/api/v1/playables/${q}/sources/${w.sourceId}/master.m3u8?t=${K}`)).statusCode).toBe(403);
  });

  it('atividade nunca guarda link assinado: a legenda enviada e o título editado gravam vttUrl e pôster de reserva nulos', async () => {
    const sub = await w.app.inject({
      method: 'POST', url: `/api/v1/sources/${w.sourceId}/subtitles`, headers: w.session.headers,
      payload: { filename: 'extra.srt', language: 'eng', label: null, content: '1\n00:00:01,000 --> 00:00:02,000\nOi\n' },
    });
    expect(sub.statusCode).toBe(200);
    expect(sub.json().vttUrl).toBeNull();
    const ed = await w.app.inject({ method: 'PATCH', url: `/api/v1/titles/${w.titleId}`, headers: w.session.headers, payload: { overview: 'outra sinopse' } });
    expect(ed.statusCode).toBe(200);
    const acts = await w.db.activity.findMany();
    expect(acts.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(acts.map((a) => [a.before, a.after]))).not.toMatch(/\/s\/|\?t=/);
  });

  it('listas e título trazem a prévia assinada', async () => {
    const list = (await w.app.inject({ url: '/api/v1/titles', headers: w.session.headers })).json();
    expect(list.items[0].previewUrl).toMatch(new RegExp(`^/s/[^/]+/${p}/`));
    const title = (await w.app.inject({ url: `/api/v1/titles/${w.titleId}`, headers: w.session.headers })).json();
    expect(title.posterUrl).toMatch(new RegExp(`^/s/[^/]+/${p}/`));
    expect(title.playables[0].previewUrl).toMatch(new RegExp(`^/s/[^/]+/${p}/`));
  });

  it('Go fora: o master com token bom dá 503 MEDIA_UNAVAILABLE', async () => {
    await w.go.stop();
    try {
      w.app.mediaGate.markDown();
      const r = await w.app.inject(masterUrl);
      expect(r.statusCode).toBe(503);
      expect(r.json()).toEqual({ error: { code: 'MEDIA_UNAVAILABLE', message: 'O servidor de vídeo está fora do ar' } });
      // token ruim continua 403 antes de olhar o Go
      expect((await w.app.inject(`/api/v1/playables/${p}/master.m3u8?t=${adulterado}`)).statusCode).toBe(403);
    } finally {
      await w.go.start();
    }
  });
});

describe('MEDIA_PUBLIC_URL preenchido', () => {
  let a: MediaWorld;
  beforeAll(async () => {
    a = await openMediaWorld({ media: (go) => mediaConfigFor(go, { publicUrl: 'https://midia.exemplo.test' }) });
  });
  afterAll(async () => a?.close());

  it('as linhas do master e os links do detalhe ficam absolutos; o master continua relativo', async () => {
    const d = (await a.app.inject({ url: `/api/v1/playables/${a.playableId}`, headers: a.session.headers })).json();
    expect(d.sources[0].masterUrl).toMatch(/^\/api\/v1\//);
    expect(d.sources[0].thumbsUrl).toMatch(/^https:\/\/midia\.exemplo\.test\/s\//);
    const body = (await a.app.inject(d.sources[0].masterUrl)).body;
    const linhas = body.split('\n').filter((l) => l.includes('URI="') || (l && !l.startsWith('#')));
    expect(linhas.length).toBe(3);
    for (const l of linhas) expect(l).toContain('https://midia.exemplo.test/s/');
  });
});
