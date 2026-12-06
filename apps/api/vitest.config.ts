import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    // migra o banco modelo uma vez por execução (ver test/db.helpers.ts)
    globalSetup: ['./test/setup-db.ts'],
  },
});
