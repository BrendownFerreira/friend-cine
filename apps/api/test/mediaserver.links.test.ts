import { describe, expect, it } from 'vitest';
import { createMediaLinks, linkExpiry, redactMediaToken } from '../src/mediaserver/links.js';
import { verifyToken, type SigningKey } from '../src/mediaserver/token.js';
import { CHAVE, KEY_ID, TTL } from './mediaserver.go-de-mentira.js';

const key: SigningKey = { id: KEY_ID, secret: CHAVE };
// um segundo depois da hora cheia: agora + 1799 continua dentro da mesma validade
const agora = 1796817601;
let relogio = agora;
const now = () => relogio;
const rel = createMediaLinks({ key, ttlS: TTL, publicUrl: null, now });
const abs = createMediaLinks({ key, ttlS: TTL, publicUrl: 'https://midia.exemplo.test/', now });
const tokenDe = (url: string) => /\/s\/([^/]+)\//.exec(url)![1]!;

describe('links assinados de mídia', () => {
  it('validade arredondada para cima até a hora cheia, entre 6 e 7 horas', () => {
    expect(linkExpiry(1796817600, 21600)).toBe(1796839200);
    expect(linkExpiry(1796817601, 21600)).toBe(1796842800);
  });

  it('link relativo sem MEDIA_PUBLIC_URL e absoluto com ele, sem barra dobrada', () => {
    expect(rel.forSession(7).url('12/1/thumbs/thumbs.vtt')).toMatch(/^\/s\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}\/12\/1\/thumbs\/thumbs\.vtt$/);
    expect(abs.forSession(7).url('12/1/poster.jpg')).toMatch(/^https:\/\/midia\.exemplo\.test\/s\/[^/]+\/12\/1\/poster\.jpg$/);
  });

  it('o token cobre só o vídeo dele, leva a sessão e vence', () => {
    relogio = agora;
    const K = tokenDe(rel.forSession(7).url('12/1/a.m4s'));
    expect(verifyToken(K, '12/1/a.m4s', [key], { now: agora })).toEqual({ reason: 'ok', session: '7', keyId: KEY_ID });
    expect(verifyToken(K, '13/1/a.m4s', [key], { now: agora }).reason).toBe('prefixo');
    expect(verifyToken(K, '12/1/a.m4s', [key], { now: linkExpiry(agora, TTL) }).reason).toBe('vencido');
    expect(verifyToken(K, '12/1/a.m4s', [key], { now: linkExpiry(agora, TTL) - 1 }).reason).toBe('ok');
  });

  it('o mesmo link a hora inteira', () => {
    relogio = agora;
    const a = rel.forSession(7).url('12/1/a.m4s');
    relogio = agora + 1799;
    expect(rel.forSession(7).url('12/1/a.m4s')).toBe(a);
    relogio = agora;
  });

  it('dentro do mesmo pedido, um token por vídeo e outro para outra sessão', () => {
    const l = rel.forSession(7);
    expect(tokenDe(l.url('12/1/a.m4s'))).toBe(tokenDe(l.url('12/2/poster.jpg')));
    expect(tokenDe(l.url('12/1/a.m4s'))).toBe(l.token(12));
    expect(l.token(13)).not.toBe(l.token(12));
    expect(rel.forSession(8).token(12)).not.toBe(l.token(12));
  });

  it('caminho fora de um vídeo não vira link', () => {
    for (const p of ['sonda.vtt', '../1/a', '0/a', '-1/a', '012/a', ''])
      expect(() => rel.forSession(7).url(p), p).toThrow('Caminho de mídia fora de um vídeo');
  });

  it('o master leva o token na consulta e continua relativo à API', () => {
    expect(abs.forSession(7).master({ id: 3, playableId: 12, role: 'original' })).toMatch(/^\/api\/v1\/playables\/12\/master\.m3u8\?t=[A-Za-z0-9_.-]+$/);
    expect(abs.forSession(7).master({ id: 3, playableId: 12, role: 'custom' })).toMatch(/^\/api\/v1\/playables\/12\/sources\/3\/master\.m3u8\?t=/);
    const l = rel.forSession(7);
    expect(l.master({ id: 3, playableId: 12, role: 'original' }).split('?t=')[1]).toBe(l.token(12));
  });

  it('as linhas do master reusam o token recebido', () => {
    expect(rel.lines('abc.def')('12/1/video/index.m3u8')).toBe('/s/abc.def/12/1/video/index.m3u8');
    expect(abs.lines('abc.def')('12/1/video/index.m3u8')).toBe('https://midia.exemplo.test/s/abc.def/12/1/video/index.m3u8');
  });

  it('redactMediaToken tira o token do caminho e da consulta', () => {
    expect(redactMediaToken('/s/abc.def/12/a.m4s')).toBe('/s/***/12/a.m4s');
    expect(redactMediaToken('/api/v1/playables/12/master.m3u8?t=abc.def&x=1')).toBe('/api/v1/playables/12/master.m3u8?t=***&x=1');
  });

  it('redactMediaToken também pega a forma codificada que o roteador decodifica', () => {
    expect(redactMediaToken('/%73/abc.def/12/a.m4s')).toBe('/%73/***/12/a.m4s');
    expect(redactMediaToken('/api/v1/playables/12/master.m3u8?x=1&%74=abc.def')).toBe('/api/v1/playables/12/master.m3u8?x=1&%74=***');
    expect(redactMediaToken('/api/v1/titles?q=s')).toBe('/api/v1/titles?q=s');
    expect(redactMediaToken('/sala/abc.def')).toBe('/sala/abc.def');
  });

  it('redactMediaToken tira o token em qualquer grafia que chega ao log, e o valor de t com chave enfeitada', () => {
    const K = rel.forSession(7).token(12);
    const grafias = [
      `//s/${K}/12/a.m4s`, `/s//${K}/12/a.m4s`, `/./s/${K}/12/a.m4s`,
      `/api/v1/playables/12/master.m3u8?t[]=${K}`, `/api/v1/playables/12/master.m3u8?t%5B%5D=${K}`, `/api/v1/playables/12/master.m3u8;t=${K}`,
    ];
    for (const u of grafias) expect(redactMediaToken(u), u).not.toContain(K.split('.')[1]);
    expect(redactMediaToken('/api/v1/playables/12/master.m3u8?t[]=curto')).toBe('/api/v1/playables/12/master.m3u8?t[]=***');
    expect(redactMediaToken('/x;t=curto')).toBe('/x;t=***');
    // o que não tem a forma do token fica: id longo de imagem, nome com ponto, outro parâmetro
    const comuns = [
      '/api/v1/images/tmdb/w500/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg', '/api/v1/images/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2.webp',
      '/api/v1/titles?q=eyJhbGciOi.texto&page=2', '/api/v1/titles?tipo=filme',
    ];
    for (const u of comuns) expect(redactMediaToken(u), u).toBe(u);
  });
});
