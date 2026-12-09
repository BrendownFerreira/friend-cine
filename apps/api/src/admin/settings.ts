import { SETTINGS, routes, type Setting, type SettingDef } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { Prisma } from '../generated/mysql/client.js';

type Row = { value: unknown; updatedAt: Date; account: { displayName: string } | null };

// valor gravado que o schema da chave não aceita mais (a chave mudou de forma) vale o padrão
function toSetting(key: string, def: SettingDef, row: Row | undefined): Setting {
  const stored = row ? def.schema.safeParse(row.value) : null;
  return {
    key, description: def.description, value: stored?.success ? stored.data : def.default, defaultValue: def.default,
    updatedAt: row?.updatedAt.toISOString() ?? null, updatedBy: row?.account?.displayName ?? null,
  };
}

const rowSelect = { id: true, key: true, value: true, updatedAt: true, account: { select: { displayName: true } } } as const;

export function settingRoutes(app: FastifyInstance): void {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const config = { permission: 'settings.manage' } as const;

  typed.get(routes.listSettings.path, { config, schema: { response: { 200: routes.listSettings.response } } }, async () => {
    const rows = await db.setting.findMany({ where: { key: { in: Object.keys(SETTINGS) } }, select: rowSelect });
    return { items: Object.entries(SETTINGS).map(([key, def]) => toSetting(key, def, rows.find((r) => r.key === key))) };
  });

  typed.patch(routes.updateSetting.path, {
    config, schema: { params: routes.updateSetting.params, body: routes.updateSetting.body, response: { 200: routes.updateSetting.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { key } = req.params;
    // hasOwn: "constructor", "__proto__" e afins não são chaves
    const def = Object.hasOwn(SETTINGS, key) ? SETTINGS[key] : undefined;
    if (!def) throw new AppError('NOT_FOUND', 'Configuração desconhecida', 404);
    const parsed = def.schema.safeParse(req.body.value);
    if (!parsed.success) throw new AppError('VALIDATION', 'Valor inválido para esta configuração', 400, parsed.error.issues);
    const value = parsed.data === null ? Prisma.JsonNull : (parsed.data as Prisma.InputJsonValue);
    return db.$transaction(async (tx) => {
      const before = await tx.setting.findUnique({ where: { key }, select: rowSelect });
      const data = { value, updatedBy: actor.accountId, updatedAt: new Date() };
      const row = await tx.setting.upsert({ where: { key }, create: { key, ...data }, update: data, select: rowSelect });
      await recordActivity(tx, {
        actor, entity: 'setting', entityId: row.id, action: 'update', before: before?.value ?? null, after: parsed.data, summary: `Configuração "${key}" alterada`,
      });
      return toSetting(key, def, row);
    });
  });
}
