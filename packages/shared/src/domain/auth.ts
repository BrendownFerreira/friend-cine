import { z } from 'zod';

/** Permissões por área. A lista é do código (não é tabela): quem cria permissão é o código, não o admin. */
export const PERMISSIONS = [
  'catalog.write', 'incoming.manage', 'torrent.manage', 'media.manage', 'queue.manage', 'collections.manage',
  'classification.manage', 'activity.read', 'server.read', 'accounts.manage', 'settings.manage',
] as const;
export const PermissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof PermissionSchema>;

/** Senha nova: mínimo de 8 caracteres e nunca a padrão. */
export const NewPasswordSchema = z
  .string()
  .min(8, 'A senha precisa de ao menos 8 caracteres')
  .max(256)
  .refine((v) => v.toLowerCase() !== 'admin', 'Escolha uma senha diferente da padrão');

/** Conta da sessão como a API devolve: nunca traz hash nem token. */
export const SessionAccountSchema = z.object({
  id: z.number().int().positive(),
  username: z.string(),
  /** vira o apelido nas salas */
  displayName: z.string(),
  role: z.object({ id: z.number().int().positive(), slug: z.string(), name: z.string() }),
  permissions: z.array(PermissionSchema),
  mustChangePassword: z.boolean(),
});
export type SessionAccount = z.infer<typeof SessionAccountSchema>;
