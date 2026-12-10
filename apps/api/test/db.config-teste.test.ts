import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, servidorDeTeste } from '../src/config.js';
import { configTeste } from './db.helpers.js';

// o .env da raiz não vale aqui: configTeste só o carrega onde o ambiente não define a chave (vazio conta como definido)
const CHAVES = [
  'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_TEST_NAME', 'DB_TEST_HOST', 'DB_TEST_PORT', 'DB_TEST_USER', 'DB_TEST_PASSWORD',
  'DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO',
];
const VALORES_DA_PRODUCAO = /producao\.exemplo|usuario_prod|senha-prod/;

beforeEach(() => {
  for (const k of CHAVES) vi.stubEnv(k, '');
  vi.stubEnv('TEST_DB_DRIVER', 'mysql');
  vi.stubEnv('DB_HOST', 'producao.exemplo');
  vi.stubEnv('DB_PORT', '3307');
  vi.stubEnv('DB_USER', 'usuario_prod');
  vi.stubEnv('DB_PASSWORD', 'senha-prod');
  vi.stubEnv('DB_NAME', 'fcine');
  vi.stubEnv('DB_TEST_NAME', 'fcine_test');
});
afterEach(() => vi.unstubAllEnvs());

const teste = () => {
  vi.stubEnv('DB_TEST_HOST', '127.0.0.1');
  vi.stubEnv('DB_TEST_PORT', '33077');
  vi.stubEnv('DB_TEST_USER', 'usuario_teste');
  vi.stubEnv('DB_TEST_PASSWORD', 'senha-teste');
};
/** a mensagem do erro, que cita só nomes de chave e nunca valores */
const recusa = (): string => {
  try {
    configTeste();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('devia recusar');
};

describe('configTeste com TEST_DB_DRIVER=mysql', () => {
  it('usa o servidor de teste (host, porta, usuário e senha) e o banco DB_TEST_NAME', () => {
    teste();
    expect(configTeste()).toMatchObject({
      DB_DRIVER: 'mysql', DB_HOST: '127.0.0.1', DB_PORT: 33077, DB_USER: 'usuario_teste', DB_PASSWORD: 'senha-teste', DB_NAME: 'fcine_test',
    });
  });

  it('recusa sem DB_TEST_HOST: o servidor de teste nunca é o da produção por omissão', () => {
    expect(recusa()).toMatch(/DB_TEST_HOST/);
    expect(recusa()).not.toMatch(VALORES_DA_PRODUCAO);
  });

  it('recusa DB_TEST_HOST sem DB_TEST_USER: o usuário da produção nunca vale no servidor de teste', () => {
    vi.stubEnv('DB_TEST_HOST', '127.0.0.1');
    expect(recusa()).toMatch(/DB_TEST_USER/);
    expect(recusa()).not.toMatch(VALORES_DA_PRODUCAO);
  });

  it('sem DB_TEST_PASSWORD fica sem senha, nunca a da produção; sem DB_TEST_PORT é 3306, não o DB_PORT', () => {
    vi.stubEnv('DB_TEST_HOST', '127.0.0.1');
    vi.stubEnv('DB_TEST_USER', 'usuario_teste');
    const c = configTeste();
    expect(c.DB_PASSWORD).toBeUndefined();
    expect(c.DB_PORT).toBe(3306);
    expect(c.DB_USER).toBe('usuario_teste');
  });

  it('recusa o mesmo host e porta da produção, sem caixa', () => {
    vi.stubEnv('DB_TEST_HOST', 'PRODUCAO.exemplo');
    vi.stubEnv('DB_TEST_PORT', '3307');
    vi.stubEnv('DB_TEST_USER', 'usuario_teste');
    expect(recusa()).toMatch(/DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO/);
    expect(recusa()).not.toMatch(VALORES_DA_PRODUCAO);
  });

  it('com DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO=1 aceita o servidor da produção, sempre com as credenciais de teste', () => {
    vi.stubEnv('DB_TEST_HOST', 'producao.exemplo');
    vi.stubEnv('DB_TEST_PORT', '3307');
    vi.stubEnv('DB_TEST_USER', 'usuario_teste');
    vi.stubEnv('DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO', '1');
    expect(configTeste()).toMatchObject({ DB_HOST: 'producao.exemplo', DB_PORT: 3307, DB_USER: 'usuario_teste', DB_NAME: 'fcine_test' });
    expect(configTeste().DB_PASSWORD).toBeUndefined();
  });

  it('recusa DB_TEST_NAME igual ao DB_NAME, mesmo com servidor de teste à parte', () => {
    teste();
    vi.stubEnv('DB_TEST_NAME', 'FCINE');
    expect(() => configTeste()).toThrow(/DB_NAME/);
  });
});

describe('TRANSMISSION_URL', () => {
  it('aceita http e https sem credencial embutida e deixa sem valor como ausente', () => {
    expect(loadConfig({ TRANSMISSION_URL: 'http://127.0.0.1:9091/transmission/rpc' }).TRANSMISSION_URL).toBe('http://127.0.0.1:9091/transmission/rpc');
    expect(loadConfig({ TRANSMISSION_URL: 'https://t.exemplo.com/rpc' }).TRANSMISSION_URL).toBe('https://t.exemplo.com/rpc');
    expect(loadConfig({ TRANSMISSION_URL: '' }).TRANSMISSION_URL).toBeUndefined();
  });

  it('recusa esquema que não é http nem https e texto que não é URL, sem repetir o valor', () => {
    for (const v of ['ftp://host/rpc', 'host-sem-esquema:9091']) {
      expect(() => loadConfig({ TRANSMISSION_URL: v })).toThrow(/TRANSMISSION_URL/);
      try {
        loadConfig({ TRANSMISSION_URL: v });
      } catch (e) {
        expect(String(e)).not.toContain(v);
      }
    }
  });

  it('recusa usuário ou senha embutidos na URL, sem repetir a senha', () => {
    for (const v of ['http://u:segredo@host:9091/rpc', 'http://u@host/rpc']) {
      expect(() => loadConfig({ TRANSMISSION_URL: v })).toThrow(/sem usuário nem senha/);
      try {
        loadConfig({ TRANSMISSION_URL: v });
      } catch (e) {
        expect(String(e)).not.toContain('segredo');
      }
    }
  });
});

describe('PUBLIC_URL', () => {
  it('aceita só a origem http ou https (com porta) e deixa vazio ou ausente como não configurado', () => {
    expect(loadConfig({ PUBLIC_URL: 'https://cine.exemplo.com' }).PUBLIC_URL).toBe('https://cine.exemplo.com');
    expect(loadConfig({ PUBLIC_URL: 'http://192.168.2.14:4000' }).PUBLIC_URL).toBe('http://192.168.2.14:4000');
    expect(loadConfig({ PUBLIC_URL: '' }).PUBLIC_URL).toBeUndefined();
    expect(loadConfig({}).PUBLIC_URL).toBeUndefined();
  });

  it('recusa esquema que não é http nem https, caminho, barra final, consulta, fragmento e texto que não é URL, sem repetir o valor', () => {
    for (const v of ['javascript:alert(1)', 'ftp://host', 'rede.privada', 'https://rede.privada/', 'https://rede.privada/app', 'https://rede.privada?x=1', 'https://rede.privada#x']) {
      expect(() => loadConfig({ PUBLIC_URL: v }), v).toThrow(/PUBLIC_URL/);
      try {
        loadConfig({ PUBLIC_URL: v });
      } catch (e) {
        expect(String(e)).not.toContain(v);
      }
    }
  });

  it('recusa usuário ou senha embutidos, sem repetir a senha', () => {
    for (const v of ['https://u:segredo@cine.exemplo.com', 'https://u@cine.exemplo.com']) {
      expect(() => loadConfig({ PUBLIC_URL: v }), v).toThrow(/PUBLIC_URL/);
      try {
        loadConfig({ PUBLIC_URL: v });
      } catch (e) {
        expect(String(e)).not.toContain('segredo');
      }
    }
  });
});

describe('servidorDeTeste', () => {
  const base = (extra: Record<string, string>) => loadConfig({ DB_DRIVER: 'mysql', DB_HOST: 'a', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'n', ...extra });

  it('devolve o servidor de teste, sem herdar usuário nem senha da produção', () => {
    expect(servidorDeTeste(base({ DB_TEST_HOST: 'b', DB_TEST_USER: 'ut' }))).toEqual({ DB_HOST: 'b', DB_PORT: 3306, DB_USER: 'ut', DB_PASSWORD: undefined });
  });

  it('recusa sem DB_TEST_HOST e sem DB_TEST_USER', () => {
    expect(() => servidorDeTeste(base({}))).toThrow(/DB_TEST_HOST/);
    expect(() => servidorDeTeste(base({ DB_TEST_HOST: 'b' }))).toThrow(/DB_TEST_USER/);
  });
});
