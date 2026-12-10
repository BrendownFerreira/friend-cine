import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { constantTimeEqual, linkExpiry, signToken, verifyToken, type SigningKey } from '../src/mediaserver/token.js';

// os MESMOS vetores que o Go confere em internal/assinatura (TestVetores): a API e o Go têm de concordar byte a byte
interface Vetor {
  descricao: string;
  chaves: { id: string; segredo: string }[];
  carga_json: string;
  assinado_com: string;
  token: string;
  caminho: string;
  agora: number;
  revogar?: { sessao: string; ate: number };
  esperado: string;
}
const { vetores } = JSON.parse(readFileSync(new URL('../../media/contrato/vetores.json', import.meta.url), 'utf8')) as {
  vetores: Vetor[];
};
const chavesDo = (v: Vetor): SigningKey[] => v.chaves.map((c) => ({ id: c.id, secret: c.segredo }));

const chave: SigningKey = { id: 'k1', secret: 'segredo-de-teste-com-mais-de-32-bytes!!' };
const agora = 1_796_817_600;

describe('token do servidor de mídia: vetores do contrato', () => {
  it('os vetores existem e cobrem os oito motivos e o ok', () => {
    expect(new Set(vetores.map((v) => v.esperado))).toEqual(
      new Set(['ok', 'formato', 'versao', 'chave', 'assinatura', 'vencido', 'prefixo', 'modo', 'revogado']),
    );
  });

  it('signToken reproduz o token do Go em todo vetor cuja carga tem a forma que a API emite', () => {
    let reproduzidos = 0;
    for (const v of vetores) {
      if (!v.assinado_com) continue;
      let c: Record<string, unknown>;
      try {
        c = JSON.parse(v.carga_json) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (c.s !== undefined && typeof c.s !== 'string') continue; // "s":null é forjado: a API omite o campo
      const campos = { expiresAt: c.e as number, prefix: c.p as string, ...(c.s === undefined ? {} : { session: c.s as string }) };
      // só a forma que a API emite (v 1, modo r, campos na ordem do contrato): as outras cargas foram forjadas à mão
      const forma = JSON.stringify(c.s === undefined ? { v: 1, k: c.k, e: c.e, p: c.p, m: 'r' } : { v: 1, k: c.k, e: c.e, p: c.p, s: c.s, m: 'r' });
      if (forma !== v.carga_json) continue;
      const segredo = v.chaves.find((k) => k.id === v.assinado_com)!.segredo;
      expect(signToken({ id: c.k as string, secret: segredo }, campos), v.descricao).toBe(v.token);
      reproduzidos++;
    }
    expect(reproduzidos).toBe(11);
  });

  for (const v of vetores) {
    it(`verifyToken dá "${v.esperado}": ${v.descricao}`, () => {
      const revoked = v.revogar ? new Map([[v.revogar.sessao, v.revogar.ate]]) : undefined;
      expect(verifyToken(v.token, v.caminho, chavesDo(v), { now: v.agora, revoked }).reason).toBe(v.esperado);
    });
  }
});

describe('token do servidor de mídia: além dos vetores', () => {
  it('ida e volta: o aceito devolve a sessão e o id da chave que bateu', () => {
    const t = signToken(chave, { expiresAt: agora + 60, prefix: '12/', session: '42' });
    expect(verifyToken(t, '12/hls/master.m3u8', [chave], { now: agora })).toEqual({ reason: 'ok', session: '42', keyId: 'k1' });
    const semSessao = signToken(chave, { expiresAt: agora + 60, prefix: '12/' });
    expect(verifyToken(semSessao, '12/a.m4s', [chave], { now: agora })).toEqual({ reason: 'ok', session: '', keyId: 'k1' });
  });

  it('assinatura com só o último byte trocado recusa (a comparação vai até o fim)', () => {
    const t = signToken(chave, { expiresAt: agora + 60, prefix: '12/' });
    const [carga, assin] = t.split('.') as [string, string];
    const bytes = Buffer.from(assin, 'base64url');
    bytes[31] = bytes[31]! ^ 1;
    expect(verifyToken(`${carga}.${bytes.toString('base64url')}`, '12/a.m4s', [chave], { now: agora }).reason).toBe('assinatura');
  });

  it('assinatura truncada (prefixo da certa) recusa sem lançar', () => {
    const t = signToken(chave, { expiresAt: agora + 60, prefix: '12/' });
    const [carga, assin] = t.split('.') as [string, string];
    const curta = Buffer.from(assin, 'base64url').subarray(0, 16).toString('base64url');
    expect(verifyToken(`${carga}.${curta}`, '12/a.m4s', [chave], { now: agora }).reason).toBe('formato');
  });

  it('chave com segredo de menos de 32 bytes nunca autentica, como no Go', () => {
    const curta: SigningKey = { id: 'c', secret: 'curto' };
    const t = `${Buffer.from('{"v":1,"k":"c","e":1796821200,"p":"12/","m":"r"}').toString('base64url')}.${createHmac('sha256', 'curto')
      .update('{"v":1,"k":"c","e":1796821200,"p":"12/","m":"r"}')
      .digest('base64url')}`;
    expect(verifyToken(t, '12/a.m4s', [curta], { now: agora }).reason).toBe('assinatura');
  });

  it('carga com número fracionário, expoente, ou lixo depois do objeto recusa por formato', () => {
    for (const json of [
      '{"v":1,"k":"k1","e":1.5,"p":"12/","m":"r"}',
      '{"v":1e0,"k":"k1","e":1796821200,"p":"12/","m":"r"}',
      '{"v":1,"k":"k1","e":1796821200,"p":"12/","m":"r"} x',
      '{"v":1,"k":"k1","e":1796821200,"p":"12/","m":"r",}',
      '{"v":1,"k":1,"e":1796821200,"p":"12/","m":"r"}',
      '{"v":1,"k":"k1","e":1796821200,"p":"12/\u0001","m":"r"}', // caractere de controle cru dentro do texto
      '{"v":1,"k":"k1","e":1796821200,"p":"12/\\x","m":"r"}', // escape inválido
    ]) {
      const t = `${Buffer.from(json).toString('base64url')}.${createHmac('sha256', chave.secret).update(json).digest('base64url')}`;
      expect(verifyToken(t, '12/a.m4s', [chave], { now: agora }).reason, json).toBe('formato');
    }
    const comEspacos = ' { "v" : 1 , "k" : "k1" , "e" : 1796821200 , "p" : "12/" , "m" : "r" } ';
    const t = `${Buffer.from(comEspacos).toString('base64url')}.${createHmac('sha256', chave.secret).update(comEspacos).digest('base64url')}`;
    expect(verifyToken(t, '12/a.m4s', [chave], { now: agora }).reason).toBe('ok');
  });

  it('sem now, usa o relógio do sistema', () => {
    const real = Math.floor(Date.now() / 1000);
    expect(verifyToken(signToken(chave, { expiresAt: real + 60, prefix: '1/' }), '1/a', [chave]).reason).toBe('ok');
    expect(verifyToken(signToken(chave, { expiresAt: real - 1, prefix: '1/' }), '1/a', [chave]).reason).toBe('vencido');
  });

  it('revogação só vale enquanto now < até', () => {
    const t = signToken(chave, { expiresAt: agora + 3600, prefix: '12/', session: '7' });
    const revoked = new Map([['7', agora + 10]]);
    expect(verifyToken(t, '12/a.m4s', [chave], { now: agora + 9, revoked }).reason).toBe('revogado');
    expect(verifyToken(t, '12/a.m4s', [chave], { now: agora + 10, revoked }).reason).toBe('ok');
    expect(verifyToken(t, '12/a.m4s', [chave], { now: agora, revoked: new Map([['8', agora + 10]]) }).reason).toBe('ok');
  });
});

describe('constantTimeEqual', () => {
  const a = Buffer.from('0123456789abcdef0123456789abcdef');
  it('iguais: true', () => expect(constantTimeEqual(a, Buffer.from(a))).toBe(true));
  it('prefixo de um no outro: false, nos dois sentidos, sem lançar', () => {
    expect(constantTimeEqual(a, a.subarray(0, 16))).toBe(false);
    expect(constantTimeEqual(a.subarray(0, 16), a)).toBe(false);
    expect(constantTimeEqual(a, Buffer.alloc(0))).toBe(false);
  });
  it('mesmo tamanho, último byte diferente: false', () => {
    const b = Buffer.from(a);
    b[31] = b[31]! ^ 1;
    expect(constantTimeEqual(a, b)).toBe(false);
  });
});

describe('linkExpiry', () => {
  it('arredonda para cima até a hora cheia depois da duração mínima (o exemplo do contrato)', () => {
    const h1220 = 1_796_817_600 + 20 * 60; // 12:20 de um dia qualquer, a hora cheia é múltipla de 3600
    expect(linkExpiry(h1220, 3600)).toBe(1_796_817_600 + 2 * 3600);
  });
  it('na hora cheia exata não pula mais uma hora; com 6 h dá de 6 a 7 h', () => {
    expect(linkExpiry(agora, 3600)).toBe(agora + 3600);
    expect(linkExpiry(agora + 1, 6 * 3600) - (agora + 1)).toBe(7 * 3600 - 1);
  });
});
