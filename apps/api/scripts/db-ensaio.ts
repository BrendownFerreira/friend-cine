// npm run db:ensaio: clona o banco de produção (DB_NAME, só lido) em DB_TEST_NAME, aplica as migrações novas nele e mostra as contagens.
import { fileURLToPath } from 'node:url';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { clonarMysql, TABELAS_EM_ORDEM } from '../src/db/clonar.js';
import { semSenha } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

const tabela = (c: Record<string, number>) => TABELAS_EM_ORDEM.map((t) => `  ${t}: ${c[t] ?? 0}`).join('\n');

try {
  const base = loadConfig({ ...process.env, DB_DRIVER: 'mysql' });
  const teste = base.DB_TEST_NAME;
  if (!teste) throw new Error('falta DB_TEST_NAME no .env: o banco de ensaio, criado à mão');
  const conn = await mariadb.createConnection({ host: base.DB_HOST, port: base.DB_PORT, user: base.DB_USER, password: base.DB_PASSWORD, bigIntAsNumber: true });
  try {
    console.log(`Clonando ${base.DB_NAME} (só leitura) em ${teste}...`);
    const antes = await clonarMysql(conn, base.DB_NAME!, teste);
    console.log(`Depois do clone:\n${tabela(antes)}`);
    await migrar({ ...base, DB_NAME: teste });
    const depois: Record<string, number> = {};
    for (const t of TABELAS_EM_ORDEM) depois[t] = Number(((await conn.query(`SELECT COUNT(*) AS n FROM \`${teste}\`.\`${t}\``)) as { n: number }[])[0]!.n);
    console.log(`Depois de migrar ${teste}:\n${tabela(depois)}`);
  } finally {
    await conn.end();
  }
} catch (err) {
  console.error(`Ensaio não feito: ${semSenha((err as Error).message ?? String(err), process.env.DB_PASSWORD)}`);
  process.exitCode = 1;
}
