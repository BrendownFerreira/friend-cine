// Cópia do banco antes do update (scripts/unix/atualizar.sh), em DATA_DIR/backups/fcine-AAAAMMDD-HHMMSS.{sql,db}.
// Lê o .env da pasta atual com os mesmos padrões de apps/api/src/config.ts. Sai com erro se a cópia falhar.
// MySQL/MariaDB: mariadb-dump (ou mysqldump) --single-transaction; a senha vai por MYSQL_PWD, nunca na linha de comando.
// SQLite: VACUUM INTO, que copia também o que ainda está no -wal (copiar só o arquivo perderia o que não foi gravado nele).
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// a cópia leva o banco inteiro: pasta e arquivo só para o dono (vale também para o mariadb-dump, que herda)
process.umask(0o077);

const falhar = (msg) => {
  console.error(`[ERRO] ${msg}`);
  process.exit(1);
};

try {
  process.loadEnvFile('.env');
} catch (err) {
  if (err.code !== 'ENOENT') falhar(`não consegui ler o .env: ${err.message}`);
}
const env = process.env;
const dataDir = path.resolve(env.DATA_DIR || './data');
const pasta = path.join(dataDir, 'backups');
const d = new Date();
const dois = (n) => String(n).padStart(2, '0');
const carimbo = `${d.getFullYear()}${dois(d.getMonth() + 1)}${dois(d.getDate())}-${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}`;

if ((env.DB_DRIVER || 'sqlite') === 'mysql') {
  const faltam = ['DB_HOST', 'DB_USER', 'DB_NAME'].filter((k) => !env[k]);
  if (faltam.length) falhar(`DB_DRIVER=mysql exige ${faltam.join(', ')} no .env`);
  mkdirSync(pasta, { recursive: true });
  const destino = path.join(pasta, `fcine-${carimbo}.sql`);
  const args = ['--single-transaction', `--host=${env.DB_HOST}`, `--port=${env.DB_PORT || '3306'}`, `--user=${env.DB_USER}`, `--result-file=${destino}`, env.DB_NAME];
  const filhoEnv = { ...env };
  if (env.DB_PASSWORD) filhoEnv.MYSQL_PWD = env.DB_PASSWORD;
  else delete filhoEnv.MYSQL_PWD;
  let r;
  for (const bin of ['mariadb-dump', 'mysqldump']) {
    r = spawnSync(bin, args, { env: filhoEnv, stdio: ['ignore', 'inherit', 'inherit'] });
    if (r.error?.code !== 'ENOENT') break;
  }
  if (r.error?.code === 'ENOENT') falhar('não achei mariadb-dump nem mysqldump (instale o cliente do MariaDB: apk add mariadb-client).');
  if (r.error || r.status !== 0) {
    rmSync(destino, { force: true }); // cópia pela metade não serve de volta
    falhar(`a cópia do banco ${env.DB_NAME} falhou (${r.error?.message ?? `saída ${r.status}`}).`);
  }
  console.log(`Cópia do banco: ${destino}`);
} else {
  const arquivo = path.resolve(env.DB_FILE || path.join(dataDir, 'fcine.db'));
  if (!existsSync(arquivo)) {
    console.log(`Sem banco em ${arquivo} ainda: nada a copiar.`);
    process.exit(0);
  }
  mkdirSync(pasta, { recursive: true });
  const destino = path.join(pasta, `fcine-${carimbo}.db`);
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(arquivo, { readOnly: true });
    try {
      db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
    } finally {
      db.close();
    }
  } catch (err) {
    rmSync(destino, { force: true });
    falhar(`a cópia de ${arquivo} falhou: ${err.message}`);
  }
  console.log(`Cópia do banco: ${destino}`);
}
