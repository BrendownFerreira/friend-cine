import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

/** Migra uma vez: um SQLite modelo que cada teste copia, ou o banco DB_TEST_NAME com TEST_DB_DRIVER=mysql. */
export default async function setup(project: TestProject) {
  const pasta = mkdtempSync(path.join(tmpdir(), 'fcine-teste-'));
  project.provide('pastaBancosTeste', pasta);
  await migrar(process.env.TEST_DB_DRIVER === 'mysql' ? configTeste() : configTeste(path.join(pasta, 'modelo.db')));
  return () => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 });
}
