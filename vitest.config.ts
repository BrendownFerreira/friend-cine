import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Vitest 5 não lê mais vitest.workspace.ts: os projetos entram por test.projects.
// Glob sem correspondência (ou lista vazia) é erro, então só lista as pastas que já existem.
const projects = ['apps/*', 'packages/*'].filter((glob) => existsSync(glob.replace('/*', '')));

export default defineConfig({
  test: projects.length ? { projects } : {},
});
