// npm run admin:repor: quem ficou trancado fora repõe a senha da conta de admin (ADMIN_USERNAME, ADMIN_PASSWORD do .env; padrão
// admin/admin), religa a conta, encerra as sessões dela e liga a troca obrigatória. Vale com o serviço parado ou no ar.
import { fileURLToPath } from 'node:url';
import { resetAdmin } from '../src/auth/seed.js';
import { loadConfig } from '../src/config.js';
import { createDb, semSenha } from '../src/db/index.js';

// .env e DATA_DIR à raiz, como no npm start
process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: vale o ambiente */
}

try {
  const config = loadConfig();
  const db = await createDb(config);
  try {
    const r = await resetAdmin(db, config);
    // a senha nunca vai para o terminal: só de onde ela vem
    console.log(`Conta ${r.username} reposta (${r.revokedSessions} sessão(ões) encerrada(s)).`);
    console.log('Entre com a senha de ADMIN_PASSWORD (padrão: admin) e troque-a no primeiro acesso.');
  } finally {
    await db.$disconnect();
  }
} catch (err) {
  console.error(`Senha do admin não reposta: ${semSenha((err as Error).message ?? String(err), process.env.DB_PASSWORD)}`);
  process.exitCode = 1;
}
