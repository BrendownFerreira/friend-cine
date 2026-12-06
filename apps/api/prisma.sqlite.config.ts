import { defineConfig } from 'prisma/config';

// DATABASE_URL (file:caminho) vem de src/db/migrar.ts.
export default defineConfig({
  schema: 'prisma/sqlite/schema.prisma',
  migrations: { path: 'prisma/sqlite/migrations' },
  datasource: { url: process.env.DATABASE_URL },
});
