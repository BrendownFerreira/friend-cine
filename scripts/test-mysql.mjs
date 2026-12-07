// npm run test:mysql: a suíte da API no MariaDB/MySQL de teste (DB_TEST_NAME no servidor local DB_TEST_*, esvaziado pelos testes).
import { spawnSync } from 'node:child_process';
import process from 'node:process';

try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}
// só confere a presença das chaves; o servidor da produção (host e porta iguais aos de DB_HOST/DB_PORT) é recusado pelo configTeste
// no setup global da suíte, antes de qualquer teste, salvo DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO=1
const faltam = ['DB_TEST_NAME', 'DB_TEST_HOST', 'DB_TEST_USER'].filter((k) => !process.env[k]);
if (faltam.length) {
  process.stderr.write(
    `test:mysql exige ${faltam.join(', ')} no .env: um banco de teste criado à mão num MariaDB local (DB_TEST_HOST, DB_TEST_PORT, DB_TEST_USER, DB_TEST_PASSWORD, ` +
      'DB_TEST_NAME; ver "Using MariaDB or MySQL" no README). Nunca o servidor da produção: os testes esvaziam o banco de teste.' + '\n',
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
