import { PERMISSIONS } from '@friend-cine/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { hashPassword } from './password.js';
import { revokeAccountSessions } from './sessions.js';

type AdminConfig = Pick<Config, 'ADMIN_USERNAME' | 'ADMIN_PASSWORD'>;

/** Cargos de sistema; o admin recebe toda permissão da lista, inclusive as que o código ganhar depois. */
async function ensureRoles(db: Db): Promise<{ adminRoleId: number }> {
  const now = new Date();
  const role = (slug: string, name: string) =>
    db.role.upsert({ where: { slug }, create: { slug, name, system: true, createdAt: now, updatedAt: now }, update: {}, select: { id: true } });
  const admin = await role('admin', 'Administrador');
  await role('user', 'Usuário');
  const tem = new Set((await db.rolePermission.findMany({ where: { roleId: admin.id }, select: { permission: true } })).map((p) => p.permission));
  const faltam = PERMISSIONS.filter((p) => !tem.has(p));
  if (faltam.length) await db.rolePermission.createMany({ data: faltam.map((permission) => ({ roleId: admin.id, permission })) });
  return { adminRoleId: admin.id };
}

/**
 * Cargos `admin` (todas as permissões) e `user` (nenhuma) e, se não há conta nenhuma, a conta `ADMIN_USERNAME` com
 * `ADMIN_PASSWORD` e troca obrigatória. Idempotente: roda em toda subida, depois da cópia de partida.
 */
export async function ensureDefaults(db: Db, config: AdminConfig): Promise<{ createdAdmin: boolean }> {
  const { adminRoleId } = await ensureRoles(db);
  if ((await db.account.count()) > 0) return { createdAdmin: false };
  const now = new Date();
  await db.account.create({
    data: {
      username: config.ADMIN_USERNAME, displayName: config.ADMIN_USERNAME, passwordHash: await hashPassword(config.ADMIN_PASSWORD),
      roleId: adminRoleId, mustChangePassword: true, createdAt: now, updatedAt: now,
    },
  });
  return { createdAdmin: true };
}

/**
 * Caminho de quem ficou trancado fora (`npm run admin:repor`): a conta `ADMIN_USERNAME` volta a ter `ADMIN_PASSWORD`, o cargo
 * admin, fica ligada e com troca obrigatória, e as sessões dela são encerradas. Cria a conta se ela não existe.
 */
export async function resetAdmin(db: Db, config: AdminConfig): Promise<{ username: string; revokedSessions: number }> {
  const { adminRoleId } = await ensureRoles(db);
  const now = new Date();
  const data = { passwordHash: await hashPassword(config.ADMIN_PASSWORD), roleId: adminRoleId, mustChangePassword: true, disabledAt: null, updatedAt: now };
  const conta = await db.account.upsert({
    where: { username: config.ADMIN_USERNAME },
    create: { ...data, username: config.ADMIN_USERNAME, displayName: config.ADMIN_USERNAME, createdAt: now },
    update: data,
    select: { id: true, username: true },
  });
  return { username: conta.username ?? config.ADMIN_USERNAME, revokedSessions: await revokeAccountSessions(db, conta.id) };
}
