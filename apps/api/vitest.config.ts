import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    // migra o banco modelo uma vez por execução (ver test/db.helpers.ts)
    globalSetup: ['./test/setup-db.ts'],
    // o primeiro teste de cada arquivo paga a partida a frio do Prisma (até ~6 s com 16 workers juntos)
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
