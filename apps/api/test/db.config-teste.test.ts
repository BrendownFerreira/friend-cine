import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, servidorDeTeste } from '../src/config.js';
import { configTeste } from './db.helpers.js';

// o .env da raiz não vale aqui: configTeste só o carrega onde o ambiente não define a chave (vazio conta como definido)
const CHAVES = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_TEST_NAME', 'DB_TEST_HOST', 'DB_TEST_PORT', 'DB_TEST_USER', 'DB_TEST_PASSWORD'];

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

describe('configTeste com TEST_DB_DRIVER=mysql', () => {
  it('com as chaves DB_TEST_* usa o servidor de teste e o banco DB_TEST_NAME', () => {
    vi.stubEnv('DB_TEST_HOST', '127.0.0.1');
    vi.stubEnv('DB_TEST_PORT', '33077');
    vi.stubEnv('DB_TEST_USER', 'usuario_teste');
    vi.stubEnv('DB_TEST_PASSWORD', 'senha-teste');
    expect(configTeste()).toMatchObject({
      DB_DRIVER: 'mysql', DB_HOST: '127.0.0.1', DB_PORT: 33077, DB_USER: 'usuario_teste', DB_PASSWORD: 'senha-teste', DB_NAME: 'fcine_test',
    });
  });

  it('sem as chaves DB_TEST_* cai no DB_* (o servidor de antes, outro banco)', () => {
    expect(configTeste()).toMatchObject({
      DB_HOST: 'producao.exemplo', DB_PORT: 3307, DB_USER: 'usuario_prod', DB_PASSWORD: 'senha-prod', DB_NAME: 'fcine_test',
    });
  });

  it('cada chave de teste que falta cai na DB_* correspondente', () => {
    vi.stubEnv('DB_TEST_HOST', '127.0.0.1');
    expect(configTeste()).toMatchObject({ DB_HOST: '127.0.0.1', DB_PORT: 3307, DB_USER: 'usuario_prod', DB_PASSWORD: 'senha-prod' });
  });

  it('recusa DB_TEST_NAME igual ao DB_NAME, mesmo com servidor de teste à parte', () => {
    vi.stubEnv('DB_TEST_HOST', '127.0.0.1');
    vi.stubEnv('DB_TEST_NAME', 'FCINE');
    expect(() => configTeste()).toThrow(/DB_NAME/);
  });
});

describe('servidorDeTeste', () => {
  it('o clone de produção para teste lê de um servidor e escreve em outro', () => {
    const base = loadConfig({ DB_DRIVER: 'mysql', DB_HOST: 'a', DB_USER: 'u', DB_NAME: 'n', DB_TEST_HOST: 'b', DB_TEST_PORT: '33077' });
    expect(servidorDeTeste(base)).toEqual({ DB_HOST: 'b', DB_PORT: 33077, DB_USER: 'u', DB_PASSWORD: undefined });
  });
});
