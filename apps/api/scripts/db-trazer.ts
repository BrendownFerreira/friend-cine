// npm run db:trazer [banco MySQL]: copia os dados de um banco do servidor de teste (DB_TEST_*; padrão DB_TEST_NAME) para o SQLite local (DB_FILE), que é esvaziado.
import { fileURLToPath } from 'node:url';
import { loadConfig, servidorDeTeste } from '../src/config.js';
import { trazerParaSqlite } from '../src/db/clonar.js';
import { createDb, semSenhas } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

try {
  const mysql = loadConfig({ ...process.env, DB_DRIVER: 'mysql' });
  const banco = process.argv[2] ?? mysql.DB_TEST_NAME;
  if (!banco) throw new Error('informe o banco MySQL ou ponha DB_TEST_NAME no .env');
  const servidor = servidorDeTeste(mysql); // recusa sem DB_TEST_HOST/USER e o servidor da produção, antes de tocar em qualquer banco
  const sqlite = loadConfig({ ...process.env, DB_DRIVER: 'sqlite' });
  console.log(`Trazendo ${banco} para ${sqlite.DB_FILE} (o SQLite local é esvaziado)...`);
  await migrar(sqlite);
  const origem = await createDb({ ...mysql, ...servidor, DB_NAME: banco });
  const destino = await createDb(sqlite);
  try {
    const c = await trazerParaSqlite(origem, destino);
    console.log(`Cópia concluída:\n${Object.entries(c).map(([t, n]) => `  ${t}: ${n}`).join('\n')}`);
  } finally {
    await origem.$disconnect();
    await destino.$disconnect();
  }
} catch (err) {
  console.error(`Cópia não feita: ${semSenhas((err as Error).message ?? String(err), process.env.DB_PASSWORD, process.env.DB_TEST_PASSWORD)}`);
  process.exitCode = 1;
}
