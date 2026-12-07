// npm run test:mysql: a suíte da API no MariaDB/MySQL de teste (DB_TEST_NAME no servidor DB_TEST_HOST/PORT/USER/PASSWORD, esvaziado pelos testes).
import { spawnSync } from 'node:child_process';
import process from 'node:process';

try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}
if (!process.env.DB_TEST_NAME) {
  process.stderr.write(
    'test:mysql exige DB_TEST_NAME no .env: um banco de teste criado à mão, de preferência num MariaDB local (DB_TEST_HOST, DB_TEST_PORT, DB_TEST_USER, DB_TEST_PASSWORD; ver "Using MariaDB or MySQL" no README). Os testes o esvaziam.\n',
  );
  process.exit(1);
}
// os arquivos de teste dividem um banco só: sem paralelismo entre arquivos
const r = spawnSync(
  process.execPath,
  ['node_modules/vitest/vitest.mjs', 'run', 'apps/api', '--no-file-parallelism', ...process.argv.slice(2)],
  { stdio: 'inherit', env: { ...process.env, TEST_DB_DRIVER: 'mysql' } },
);
process.exit(r.status ?? 1);
