import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Config } from '../config.js';
import { semSenha } from './index.js';

// src/db e dist/db ficam dois níveis abaixo de apps/api, onde estão prisma.mysql.config.ts e prisma.sqlite.config.ts
const RAIZ_API = fileURLToPath(new URL('../../', import.meta.url));
const CLI = createRequire(import.meta.url).resolve('prisma/build/index.js');

/** URL que o CLI do Prisma pede. Tem a senha: só vai para o env do processo filho, nunca para log. */
export function urlDoBanco(config: Config): string {
  if (config.DB_DRIVER === 'sqlite') return 'file:' + config.DB_FILE.replace(/\\/g, '/');
  const e = (v: string | undefined) => encodeURIComponent(v ?? '');
  const login = config.DB_PASSWORD ? `${e(config.DB_USER)}:${e(config.DB_PASSWORD)}` : e(config.DB_USER);
  return `mysql://${login}@${config.DB_HOST}:${config.DB_PORT}/${e(config.DB_NAME)}`;
}

/** Aplica as migrações pendentes (`prisma migrate deploy`) no banco do `DB_DRIVER`. */
export async function migrar(config: Config): Promise<void> {
  if (config.DB_DRIVER === 'sqlite') mkdirSync(path.dirname(config.DB_FILE), { recursive: true });
  const args = [CLI, 'migrate', 'deploy', '--config', `prisma.${config.DB_DRIVER}.config.ts`];
  try {
    await promisify(execFile)(process.execPath, args, {
      cwd: RAIZ_API,
      env: { ...process.env, DATABASE_URL: urlDoBanco(config), PRISMA_HIDE_UPDATE_MESSAGE: '1' },
      windowsHide: true,
    });
  } catch (err) {
    const { stdout = '', stderr = '', message = String(err) } = err as { stdout?: string; stderr?: string; message?: string };
    const saida = (stderr + '\n' + stdout).trim() || message;
    // eslint-disable-next-line preserve-caught-error -- sem cause: o erro do filho carrega o env com a URL e a senha
    throw new Error(`Migração do banco (${config.DB_DRIVER}) falhou: ${semSenha(saida, config.DB_PASSWORD)}`);
  }
}
