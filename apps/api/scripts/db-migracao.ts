// npm run db:migracao -- <nome>: cria (sem aplicar) a migração do MySQL com "prisma migrate dev --create-only".
// Usa o banco do .env (DB_*) e o DB_SHADOW_NAME como rascunho; as URLs, com a senha, só existem no env do processo filho.
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { semSenha } from '../src/db/index.js';
import { urlDoBanco } from '../src/db/migrar.js';

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

const senha = process.env.DB_PASSWORD;
try {
  const nome = process.argv[2];
  if (!nome) throw new Error('informe o nome da migração: npm run db:migracao -- <nome>');
  // o dialeto MySQL é a fonte do esquema, qualquer que seja o DB_DRIVER de uso
  const config = loadConfig({ ...process.env, DB_DRIVER: 'mysql' });
  const sombra = config.DB_SHADOW_NAME;
  if (!sombra)
    throw new Error(
      'DB_SHADOW_NAME não está no .env: crie um banco vazio de rascunho e preencha a chave (ver README)',
    );
  if (sombra.toLowerCase() === config.DB_NAME?.toLowerCase())
    throw new Error('DB_SHADOW_NAME não pode ser o banco de DB_NAME: o Prisma o esvazia');
  const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    [cli, 'migrate', 'dev', '--create-only', '--name', nome, '--config', 'prisma.mysql.config.ts'],
    {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: {
        ...process.env,
        DATABASE_URL: urlDoBanco(config),
        SHADOW_DATABASE_URL: urlDoBanco({ ...config, DB_NAME: sombra }),
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
      },
      windowsHide: true,
    },
  );
  console.log(semSenha(stdout + stderr, senha));
  console.log(
    'Migração criada, não aplicada. Revise o migration.sql: o Prisma não conhece CHECKs, gatilhos, colunas geradas, índices únicos parciais nem collations.',
  );
} catch (err) {
  const e = err as { stdout?: string; stderr?: string; message?: string };
  console.error(
    `Migração não criada: ${semSenha(((e.stderr ?? '') + (e.stdout ?? '')).trim() || (e.message ?? String(err)), senha)}`,
  );
  process.exitCode = 1;
}
