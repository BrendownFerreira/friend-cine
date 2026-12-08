import { defineProject } from 'vitest/config';

// no MySQL cada teste esvazia e reinicia 13 tabelas pela rede (~74 ms por ida e volta num servidor da LAN)
const timeout = process.env.TEST_DB_DRIVER === 'mysql' ? 120_000 : 15_000;

export default defineProject({
  test: {
    // migra o banco modelo uma vez por execução (ver test/db.helpers.ts)
    globalSetup: ['./test/setup-db.ts'],
    // reserva de disco zerada nos testes (ver o arquivo)
    setupFiles: ['./test/setup-disco.ts'],
    // o primeiro teste de cada arquivo paga a partida a frio do Prisma (até ~6 s com 16 workers juntos)
    testTimeout: timeout,
    hookTimeout: timeout,
  },
});
