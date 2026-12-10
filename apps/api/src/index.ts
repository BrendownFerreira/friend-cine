import { existsSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ensureDefaults } from './auth/seed.js';
import { loadConfig } from './config.js';
import { ajustarNomesDobrados } from './db/ajustar-nomes.js';
import { copiaNaPartida } from './db/copiar.js';
import { createDb, semSenha } from './db/index.js';
import { migrar } from './db/migrar.js';
import { loadMediaConfig } from './mediaserver/config.js';
import { createServer } from './server.js';

const config = loadConfig();
// antes do banco: configuração da mídia pela metade recusa a subida
const media = loadMediaConfig(process.env);
mkdirSync(config.DATA_DIR, { recursive: true });
// migrar antes de abrir: um SQLite aberto em WAL trava o CLI do Prisma ("database is locked")
console.log('Preparando o banco de dados…');
await migrar(config);
const db = await createDb(config);
await ajustarNomesDobrados(db);
// antes do scanner e do HTTP: quem atualiza do banco antigo (friend-cine.db) chega com os dados já copiados
await copiaNaPartida(config, db).catch(async (err: unknown) => {
  console.error((err as Error).message);
  await db.$disconnect();
  process.exit(1);
});
// depois da cópia: o banco antigo copiado não tem contas, e o admin padrão só nasce se não houver nenhuma
if ((await ensureDefaults(db, config)).createdAdmin)
  console.log(`Conta ${config.ADMIN_USERNAME} criada com a senha de ADMIN_PASSWORD (padrão: admin): entre e troque-a já.`);
// apps/api/{src,dist} → apps/web/build
const webBuild = fileURLToPath(new URL('../../web/build', import.meta.url));
const webDir = existsSync(webBuild) ? webBuild : undefined; // sem build do SPA, só a API responde

const { app } = await createServer({ config, db, webDir, media });
await app.listen({ port: config.PORT, host: '0.0.0.0' });

const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => `http://${i!.address}:${config.PORT}`);
console.log(`Friend Cine no ar:\n  local:  http://localhost:${config.PORT}`);
for (const a of addresses) console.log(`  rede:   ${a}`);

const shutdown = () =>
  void app
    .close()
    .finally(() => db.$disconnect())
    .catch((err: unknown) => {
      console.error(`Erro ao desligar: ${semSenha(String(err), config.DB_PASSWORD)}`);
      process.exit(1);
    });
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
