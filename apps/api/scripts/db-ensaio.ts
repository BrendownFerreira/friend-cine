// npm run db:ensaio: clona o banco de produção (DB_NAME, só lido pelas chaves DB_*) em DB_TEST_NAME no servidor de teste (DB_TEST_*),
// aplica as migrações novas nele e mostra as contagens. Com servidores diferentes, a produção só recebe SHOW e SELECT.
import { fileURLToPath } from 'node:url';
import mariadb from 'mariadb';
import { loadConfig, servidorDeTeste } from '../src/config.js';
import { ajustarNomesDobrados } from '../src/db/ajustar-nomes.js';
import { clonarMysql, TABELAS_EM_ORDEM } from '../src/db/clonar.js';
import { createDb, semSenhas } from '../src/db/index.js';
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
  const alvo = { ...base, ...servidorDeTeste(base), DB_NAME: teste }; // recusa sem DB_TEST_HOST/USER e o servidor da produção
  // logParam: false: o conector poria as linhas da consulta na mensagem de erro
  const abrir = (c: { DB_HOST?: string; DB_PORT: number; DB_USER?: string; DB_PASSWORD?: string }) =>
    mariadb.createConnection({ host: c.DB_HOST, port: c.DB_PORT, user: c.DB_USER, password: c.DB_PASSWORD, bigIntAsNumber: true, logParam: false });
  // só com DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO=1 os dois lados são o mesmo servidor: uma conexão só, com as credenciais de teste
  // (o clone, o migrar e a contagem usam o mesmo usuário)
  const mesmoServidor = alvo.DB_HOST.toLowerCase() === base.DB_HOST?.toLowerCase() && alvo.DB_PORT === base.DB_PORT;
  const leitura = await abrir(mesmoServidor ? alvo : base);
  let escrita = leitura;
  let ok = false;
  try {
    if (!mesmoServidor) {
      // a produção só é lida: a sessão recusa qualquer escrita
      await leitura.query('SET SESSION TRANSACTION READ ONLY');
      escrita = await abrir(alvo);
    }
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
    ok = true;
  } finally {
    // em erro, destroy: end() esperaria um SELECT que ficou aberto na produção
    for (const c of new Set([leitura, escrita])) {
      if (ok) await c.end();
      else c.destroy();
    }
  }
} catch (err) {
  console.error(`Ensaio não feito: ${semSenhas((err as Error).message ?? String(err), process.env.DB_PASSWORD, process.env.DB_TEST_PASSWORD)}`);
  process.exitCode = 1;
}
