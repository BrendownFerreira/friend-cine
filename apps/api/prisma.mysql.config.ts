import { defineConfig } from 'prisma/config';

// A URL (com a senha) só existe no env do processo do CLI, montada por src/db/migrar.ts; nunca é impressa.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/mysql/migrations' },
  datasource: { url: process.env.DATABASE_URL, shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL },
});
