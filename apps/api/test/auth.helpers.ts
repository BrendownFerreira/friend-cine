import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PERMISSIONS, type Permission } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth/guard.js';
import { hashPassword } from '../src/auth/password.js';
import { createSession } from '../src/auth/sessions.js';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { novoBancoTeste } from './db.helpers.js';

/**
 * App base (sem catálogo, mídia nem salas) num banco novo, ainda sem `ready` (cabem rotas de teste); feche com `app.close()`.
 * `options`: o resto do buildApp (envio de e-mail, saída do log, servidor de mídia).
 */
export async function makeAuthApp(
  env: Record<string, string> = {}, options: Pick<BuildAppOptions, 'mailer' | 'logStream' | 'media'> = {},
): Promise<{ app: FastifyInstance; db: Db }> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fc-auth-'));
  const { db, config: dbConfig } = await novoBancoTeste();
  const { DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE } = dbConfig;
  const config = { ...loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent', ...env }), DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE };
  const app = await buildApp({ config, db, ...options });
  app.addHook('onClose', async () => {
    await db.$disconnect();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { app, db };
}

/** Senha das contas criadas aqui (para os testes que entram pelo login de verdade). */
export const TEST_PASSWORD = 'senha-de-teste';

// um scrypt por arquivo de teste, não um por conta
let testHash: Promise<string> | undefined;
let n = 0;

export interface AccountSessionOptions {
  /** permissões do cargo da conta; padrão: todas (cargo `admin`) */
  permissions?: readonly Permission[];
  /** padrão: um usuário único; null: conta só com e-mail */
  username?: string | null;
  email?: string;
  /** nome mostrado (o autor nas atividades); padrão: o usuário, senão o e-mail */
  displayName?: string;
  mustChangePassword?: boolean;
}

export interface TestSession {
  /** `fc_session=<token>` */
  cookie: string;
  /** cabeçalhos prontos para o `inject` */
  headers: Record<string, string>;
  accountId: number;
}

/**
 * Conta com sessão aberta, sem passar pelo login (sem a espera do scrypt de cada entrada). Sem `permissions`, o cargo é o
 * `admin` com todas; com elas, um cargo próprio só com essas (para os casos 403).
 */
export async function accountSession(_app: FastifyInstance, db: Db, o: AccountSessionOptions = {}): Promise<TestSession> {
  const now = new Date();
  const ts = { createdAt: now, updatedAt: now };
  const id = ++n;
  const perms = o.permissions ?? PERMISSIONS;
  const slug = o.permissions ? `teste-${id}-${Date.now()}` : 'admin';
  const role = await db.role.upsert({ where: { slug }, create: { slug, name: slug, system: !o.permissions, ...ts }, update: {}, select: { id: true } });
  const tem = new Set((await db.rolePermission.findMany({ where: { roleId: role.id }, select: { permission: true } })).map((p) => p.permission));
  const faltam = perms.filter((p) => !tem.has(p));
  if (faltam.length) await db.rolePermission.createMany({ data: faltam.map((permission) => ({ roleId: role.id, permission })) });
  const username = o.username === undefined ? `conta${id}-${Date.now()}` : o.username;
  const conta = await db.account.create({
    data: { username, email: o.email ?? null, displayName: o.displayName ?? (username ?? o.email ?? '?').slice(0, 32), passwordHash: await (testHash ??= hashPassword(TEST_PASSWORD)), roleId: role.id, mustChangePassword: o.mustChangePassword ?? false, ...ts },
  });
  const { token } = await createSession(db, conta.id, { ip: '127.0.0.1', userAgent: 'teste' });
  const cookie = `${SESSION_COOKIE}=${token}`;
  return { cookie, headers: { cookie }, accountId: conta.id };
}

/** Conta admin (todas as permissões) sem troca pendente, com o cabeçalho pronto: o que os testes mandam no lugar do apelido. */
export async function adminSession(app: FastifyInstance, db: Db): Promise<{ cookie: string; headers: Record<string, string> }> {
  const { cookie, headers } = await accountSession(app, db);
  return { cookie, headers };
}
