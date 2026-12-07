// npm run db:migracao -- <nome>: escreve a próxima migração do MySQL com "prisma migrate diff" (migrações → esquema).
// Nenhum banco do app é tocado: o Prisma só aplica as migrações no DB_TEST_SHADOW_NAME (rascunho, que ele esvazia), no servidor de teste
// (DB_TEST_*, nunca o da produção), para comparar.
// As URLs, com a senha, só existem no env do processo filho.
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadConfig, servidorDeTeste } from '../src/config.js';
import { semSenhas as semSenhaDe } from '../src/db/index.js';
import { urlDoBanco } from '../src/db/migrar.js';

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

const semSenhas = (t: string) => semSenhaDe(t, process.env.DB_PASSWORD, process.env.DB_TEST_PASSWORD);
const RAIZ_API = fileURLToPath(new URL('../', import.meta.url));
const MIGRACOES = 'prisma/mysql/migrations';
try {
  const nome = process.argv[2];
  if (!nome || !/^[a-z0-9_]+$/.test(nome)) throw new Error('informe o nome da migração (minúsculas, números e _): npm run db:migracao -- <nome>');
  // o dialeto MySQL é a fonte do esquema, qualquer que seja o DB_DRIVER de uso
  const config = loadConfig({ ...process.env, DB_DRIVER: 'mysql' });
  const servidor = servidorDeTeste(config); // recusa sem DB_TEST_HOST/USER e o servidor da produção
  const sombra = config.DB_TEST_SHADOW_NAME;
  if (!sombra)
    throw new Error(
      'DB_TEST_SHADOW_NAME não está no .env: crie um banco vazio de rascunho e preencha a chave (ver README)',
    );
  // sem caixa: com lower_case_table_names=1 (padrão no Windows) FCINE e fcine são o mesmo banco
  if (sombra.toLowerCase() === config.DB_NAME?.toLowerCase())
    throw new Error('DB_TEST_SHADOW_NAME não pode ser o banco de DB_NAME: o Prisma o esvazia');
  const existentes = readdirSync(new URL(`../${MIGRACOES}/`, import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory());
  const pasta = `${MIGRACOES}/${String(existentes.length + 1).padStart(4, '0')}_${nome}`;
  const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  // sem DATABASE_URL: o diff só precisa do rascunho, e o DB_NAME não chega nem ao processo do Prisma
  const env: NodeJS.ProcessEnv = { ...process.env, SHADOW_DATABASE_URL: urlDoBanco({ ...config, ...servidor, DB_NAME: sombra }), PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  delete env.DATABASE_URL;
  // o SQL sai no stdout; a pasta nova só nasce depois, senão o Prisma a lê como migração sem arquivo
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    [cli, 'migrate', 'diff', '--from-migrations', MIGRACOES, '--to-schema', 'prisma/schema.prisma', '--script',
      '--config', 'prisma.mysql.config.ts'],
    { cwd: RAIZ_API, env, windowsHide: true },
  );
  mkdirSync(new URL(`../${pasta}/`, import.meta.url));
  writeFileSync(new URL(`../${pasta}/migration.sql`, import.meta.url), stdout);
  console.log(semSenhas(stderr).trim());
  console.log(
    `Migração escrita em apps/api/${pasta}/migration.sql (nenhum banco foi alterado; o npm start a aplica).\n` +
      'Revise antes de publicar: o Prisma não conhece colunas geradas, índices únicos parciais, collations, CHECKs nem gatilhos, e o\n' +
      'arquivo traz, mesmo sem mudança sua, linhas que os desfazem (DROP de colunas e índices, MODIFY ... JSON, chaves estrangeiras\n' +
      'trocadas). Apague tudo que não é a sua mudança; sem mudança no esquema, o arquivo tem de ficar vazio.',
  );
} catch (err) {
  const e = err as { stdout?: string; stderr?: string; message?: string };
  console.error(
    `Migração não criada: ${semSenhas(((e.stderr ?? '') + (e.stdout ?? '')).trim() || (e.message ?? String(err)))}`,
  );
  process.exitCode = 1;
}
