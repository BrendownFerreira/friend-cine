import { describe, expect, it } from 'vitest';
import { loadMediaConfig } from '../src/mediaserver/config.js';
import { HOUR, linkExpiry } from '../src/mediaserver/token.js';

const chave = 'a'.repeat(64);
const token = 'b'.repeat(64);
const completo = {
  MEDIA_URL: 'http://127.0.0.1:4100',
  MEDIA_CONTROL_URL: 'http://127.0.0.1:4101/',
  MEDIA_CONTROL_TOKEN: token,
  MEDIA_SIGNING_KEY: chave,
};

function erroDe(env: Record<string, string | undefined>): string {
  try {
    loadMediaConfig(env);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('não lançou');
}

describe('loadMediaConfig', () => {
  it('nada configurado (ou só vazios e os opcionais): null', () => {
    expect(loadMediaConfig({})).toBeNull();
    expect(loadMediaConfig({ MEDIA_URL: '', MEDIA_SIGNING_KEY: '  ', MEDIA_SIGNING_KEY_ID: '1', MEDIA_LINK_TTL_S: '21600' })).toBeNull();
  });

  it('o mínimo: padrões de id da chave (1, o mesmo do Go) e de validade (6 h), sem endereço público; barra final tirada', () => {
    expect(loadMediaConfig(completo)).toEqual({
      url: 'http://127.0.0.1:4100',
      controlUrl: 'http://127.0.0.1:4101',
      controlToken: token,
      signingKey: { id: '1', secret: chave },
      linkTtlS: 21600,
      publicUrl: null,
    });
  });

  it('tudo preenchido: id da chave, validade e MEDIA_PUBLIC_URL (links absolutos) com caminho', () => {
    const c = loadMediaConfig({
      ...completo,
      MEDIA_SIGNING_KEY_ID: 'chave_2-b',
      MEDIA_LINK_TTL_S: '7200',
      MEDIA_PUBLIC_URL: 'https://midia.exemplo.com/fc/',
    });
    expect(c).toMatchObject({ signingKey: { id: 'chave_2-b', secret: chave }, linkTtlS: 7200, publicUrl: 'https://midia.exemplo.com/fc' });
  });

  it('configuração pela metade: lista o que falta, só pelos nomes', () => {
    const msg = erroDe({ MEDIA_SIGNING_KEY: chave });
    expect(msg).toContain('MEDIA_URL');
    expect(msg).toContain('MEDIA_CONTROL_URL');
    expect(msg).toContain('MEDIA_CONTROL_TOKEN');
    expect(msg).not.toContain(chave);
  });

  it('segredo curto recusa (32 bytes, como o Go), e a mensagem nunca traz o valor', () => {
    const curto = 'segredo-curto-31-bytes-xxxxxxxx';
    expect(Buffer.byteLength(curto)).toBe(31);
    for (const nome of ['MEDIA_SIGNING_KEY', 'MEDIA_CONTROL_TOKEN']) {
      const msg = erroDe({ ...completo, [nome]: curto });
      expect(msg).toContain(nome);
      expect(msg).not.toContain(curto);
    }
    // 32 bytes contados em UTF-8: 16 "é" são 32 bytes
    expect(loadMediaConfig({ ...completo, MEDIA_SIGNING_KEY: 'é'.repeat(16) })?.signingKey.secret).toBe('é'.repeat(16));
  });

  it('URL só http ou https, sem usuário nem senha; a mensagem não repete a URL', () => {
    for (const [nome, valor] of [
      ['MEDIA_URL', 'ftp://127.0.0.1:4100'],
      ['MEDIA_CONTROL_URL', 'não é url'],
      ['MEDIA_PUBLIC_URL', 'javascript:alert(1)'],
      ['MEDIA_CONTROL_URL', `http://u:${token}@127.0.0.1:4101`],
    ] as const) {
      const msg = erroDe({ ...completo, [nome]: valor });
      expect(msg, valor).toContain(nome);
      expect(msg, valor).not.toContain(valor);
      expect(msg, valor).not.toContain(token);
    }
  });

  // teto = 30 dias - 1 h de arredondamento - 1 h de folga da revogação - 5 min de renovação da sessão: o link nunca passa do
  // fim da sessão que o pediu, e o prazo da revogação cabe nos 30 dias que o Go aceita
  const TETO = 30 * 86400 - 2 * HOUR - 300;
  it('com a validade no teto, o prazo da revogação (linkExpiry + 1 h de folga) cabe nos 30 dias do Go no pior arredondamento', () => {
    const agora = 1_800_000_000;
    const pior = agora + (HOUR - ((agora + TETO) % HOUR)) + 1; // agora + TETO passa 1 s da hora cheia
    expect((pior + TETO) % HOUR).toBe(1);
    expect(linkExpiry(pior, TETO) + HOUR - pior).toBeLessThanOrEqual(30 * 86400);
  });

  it('id da chave fora de [A-Za-z0-9_-]{1,32} e validade que não é inteiro entre 60 s e o teto recusam', () => {
    expect(erroDe({ ...completo, MEDIA_SIGNING_KEY_ID: 'com espaço' })).toContain('MEDIA_SIGNING_KEY_ID');
    expect(erroDe({ ...completo, MEDIA_SIGNING_KEY_ID: 'x'.repeat(33) })).toContain('MEDIA_SIGNING_KEY_ID');
    for (const ttl of ['0', '59', '1.5', '-10', 'seis', String(TETO + 1)]) {
      expect(erroDe({ ...completo, MEDIA_LINK_TTL_S: ttl }), ttl).toContain('MEDIA_LINK_TTL_S');
    }
    expect(loadMediaConfig({ ...completo, MEDIA_LINK_TTL_S: String(TETO) })?.linkTtlS).toBe(TETO);
  });

  it('vários erros saem juntos, um por variável', () => {
    const msg = erroDe({ ...completo, MEDIA_URL: 'ftp://x', MEDIA_SIGNING_KEY: 'curta' });
    expect(msg).toContain('MEDIA_URL');
    expect(msg).toContain('MEDIA_SIGNING_KEY');
  });
});
