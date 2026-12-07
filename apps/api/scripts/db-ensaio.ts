// npm run db:ensaio: clona o banco de produção (DB_NAME, só lido pelas chaves DB_*) em DB_TEST_NAME no servidor de teste (DB_TEST_*),
// aplica as migrações novas nele e mostra as contagens. Com servidores diferentes, a produção só recebe SHOW e SELECT.
import { fileURLToPath } from 'node:url';
import mariadb from 'mariadb';
import { loadConfig, servidorDeTeste } from '../src/config.js';
import { ajustarNomesDobrados } from '../src/db/ajustar-nomes.js';
import { clonarMysql, TABELAS_EM_ORDEM } from '../src/db/clonar.js';
import { createDb, semSenha } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

const tabela = (c: Record<string, number>, nomes: readonly string[] = TABELAS_EM_ORDEM) => nomes.map((t) => `  ${t}: ${c[t] ?? 0}`).join('\n');

try {
  const base = loadConfig({ ...process.env, DB_DRIVER: 'mysql' });
  const teste = base.DB_TEST_NAME;
  if (!teste) throw new Error('falta DB_TEST_NAME no .env: o banco de ensaio, criado à mão');
  const alvo = { ...base, ...servidorDeTeste(base), DB_NAME: teste };
  const abrir = (c: { DB_HOST?: string; DB_PORT: number; DB_USER?: string; DB_PASSWORD?: string }) =>
    mariadb.createConnection({ host: c.DB_HOST, port: c.DB_PORT, user: c.DB_USER, password: c.DB_PASSWORD, bigIntAsNumber: true });
  // sem DB_TEST_*, os dois lados são o mesmo servidor e vale uma conexão só, como antes
  const mesmoServidor = alvo.DB_HOST === base.DB_HOST && alvo.DB_PORT === base.DB_PORT;
  const leitura = await abrir(base);
  try {
    // a produção só é lida: a sessão recusa qualquer escrita (no mesmo servidor a conexão também grava o ensaio)
    if (!mesmoServidor) await leitura.query('SET SESSION TRANSACTION READ ONLY');
    const escrita = mesmoServidor ? leitura : await abrir(alvo);
    try {
      console.log(`Clonando ${base.DB_NAME} (só leitura, ${base.DB_HOST}:${base.DB_PORT}) em ${teste} (${alvo.DB_HOST}:${alvo.DB_PORT})...`);
      const antes = await clonarMysql(leitura, base.DB_NAME!, teste, escrita);
      // as tabelas da origem, que podem ser de antes das migrações novas (tmdb_keyword_names)
      console.log(`Depois do clone:\n${tabela(antes, Object.keys(antes))}`);
      await migrar(alvo);
      const db = await createDb(alvo);
      try {
        console.log(`Nomes dobrados acertados: ${await ajustarNomesDobrados(db)}`);
      } finally {
        await db.$disconnect();
      }
      const depois: Record<string, number> = {};
      for (const t of TABELAS_EM_ORDEM) depois[t] = Number(((await escrita.query(`SELECT COUNT(*) AS n FROM \`${teste}\`.\`${t}\``)) as { n: number }[])[0]!.n);
      console.log(`Depois de migrar ${teste}:\n${tabela(depois)}`);
    } finally {
      if (escrita !== leitura) await escrita.end();
    }
  } finally {
    await leitura.end();
  }
} catch (err) {
  console.error(`Ensaio não feito: ${semSenha(semSenha((err as Error).message ?? String(err), process.env.DB_PASSWORD), process.env.DB_TEST_PASSWORD)}`);
  process.exitCode = 1;
}
