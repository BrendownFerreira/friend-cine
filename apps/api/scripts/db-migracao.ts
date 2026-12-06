// npm run db:migracao -- <nome>: escreve a próxima migração do MySQL com "prisma migrate diff" (migrações → esquema).
// Nenhum banco do app é tocado: o Prisma só aplica as migrações no DB_SHADOW_NAME (rascunho, que ele esvazia) para comparar.
// As URLs, com a senha, só existem no env do processo filho.
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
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
const RAIZ_API = fileURLToPath(new URL('../', import.meta.url));
const MIGRACOES = 'prisma/mysql/migrations';
let pasta: string | undefined;
try {
  const nome = process.argv[2];
  if (!nome || !/^[a-z0-9_]+$/.test(nome)) throw new Error('informe o nome da migração (minúsculas, números e _): npm run db:migracao -- <nome>');
  // o dialeto MySQL é a fonte do esquema, qualquer que seja o DB_DRIVER de uso
  const config = loadConfig({ ...process.env, DB_DRIVER: 'mysql' });
  const sombra = config.DB_SHADOW_NAME;
  if (!sombra)
    throw new Error(
      'DB_SHADOW_NAME não está no .env: crie um banco vazio de rascunho e preencha a chave (ver README)',
    );
  // sem caixa: com lower_case_table_names=1 (padrão no Windows) FCINE e fcine são o mesmo banco
  if (sombra.toLowerCase() === config.DB_NAME?.toLowerCase())
    throw new Error('DB_SHADOW_NAME não pode ser o banco de DB_NAME: o Prisma o esvazia');
  const existentes = readdirSync(new URL(`../${MIGRACOES}/`, import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory());
  pasta = `${MIGRACOES}/${String(existentes.length + 1).padStart(4, '0')}_${nome}`;
  mkdirSync(new URL(`../${pasta}/`, import.meta.url));
  const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  const url = urlDoBanco({ ...config, DB_NAME: sombra });
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    [cli, 'migrate', 'diff', '--from-migrations', MIGRACOES, '--to-schema', 'prisma/schema.prisma', '--script',
      '--output', `${pasta}/migration.sql`, '--config', 'prisma.mysql.config.ts'],
    {
      cwd: RAIZ_API,
      // DATABASE_URL também no rascunho: o DB_NAME não chega nem ao processo do Prisma
      env: { ...process.env, DATABASE_URL: url, SHADOW_DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
      windowsHide: true,
    },
  );
  console.log(semSenha(stdout + stderr, senha).trim());
  console.log(
    `Migração escrita em apps/api/${pasta}/migration.sql (nenhum banco foi alterado; o npm start a aplica).\n` +
      'Revise antes de publicar: o Prisma não conhece colunas geradas, índices únicos parciais, collations, CHECKs nem gatilhos, e o arquivo\n' +
      'gerado traz DROPs dessas regras mesmo sem mudança nelas. Apague essas linhas e deixe só a mudança que você fez.',
  );
} catch (err) {
  if (pasta) rmSync(new URL(`../${pasta}/`, import.meta.url), { recursive: true, force: true });
  const e = err as { stdout?: string; stderr?: string; message?: string };
  console.error(
    `Migração não criada: ${semSenha(((e.stderr ?? '') + (e.stdout ?? '')).trim() || (e.message ?? String(err)), senha)}`,
  );
  process.exitCode = 1;
}
