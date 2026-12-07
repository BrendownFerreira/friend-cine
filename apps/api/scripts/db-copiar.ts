// npm run db:copiar [caminho do SQLite antigo]: leva os dados do friend-cine.db antigo para o banco do .env, uma vez.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { ajustarNomesDobrados } from '../src/db/ajustar-nomes.js';
import { AjusteIdsFalhou, copiarSqliteAntigo, formatarContagens } from '../src/db/copiar.js';
import { createDb, semSenha } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';

// npm -w roda aqui em apps/api: o caminho dado é relativo a quem chamou (INIT_CWD); .env e DATA_DIR, à raiz, como no npm start
const argumento = process.argv[2] ? path.resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[2]) : undefined;
process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

try {
  const config = loadConfig();
  const origem = argumento ?? path.join(config.DATA_DIR, 'friend-cine.db');
  if (!existsSync(origem)) throw new Error(`banco antigo não encontrado em ${origem}`);
  console.log('Pare o Friend Cine antes de copiar e inicie depois.');
  console.log(`Copiando ${origem} para o banco ${config.DB_DRIVER} do .env...`);
  await migrar(config);
  const db = await createDb(config);
  try {
    await ajustarNomesDobrados(db);
    const c = await copiarSqliteAntigo(origem, db, config.DB_DRIVER);
    console.log(`Cópia concluída:\n${formatarContagens(c)}`);
  } finally {
    await db.$disconnect();
  }
} catch (err) {
  const msg = semSenha((err as Error).message ?? String(err), process.env.DB_PASSWORD);
  // o commit já foi feito: os dados estão no destino, só o contador de ids ficou para trás
  if (err instanceof AjusteIdsFalhou) console.error(`${formatarContagens(err.contagens)}\n${msg}`);
  else console.error(`Cópia não feita: ${msg}`);
  process.exitCode = 1;
}
