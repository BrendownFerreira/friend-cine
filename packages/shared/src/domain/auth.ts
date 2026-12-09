import { z } from 'zod';

/** Permissões por área. A lista é do código (não é tabela): quem cria permissão é o código, não o admin. */
export const PERMISSIONS = [
  'catalog.write', 'incoming.manage', 'torrent.manage', 'media.manage', 'queue.manage', 'collections.manage',
  'classification.manage', 'activity.read', 'server.read', 'accounts.manage', 'settings.manage', 'invites.manage',
] as const;
export const PermissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof PermissionSchema>;

/** Senha nova: mínimo de 8 caracteres e nunca a padrão. */
export const NewPasswordSchema = z
  .string()
  .min(8, 'A senha precisa de ao menos 8 caracteres')
  .max(256)
  .refine((v) => v.toLowerCase() !== 'admin', 'Escolha uma senha diferente da padrão');

/** Usuário da conta: minúsculo (maiúscula vira minúscula, como no login), de 1 a 32 letras, números, ponto, traço ou sublinhado. */
export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{1,32}$/, 'Use de 1 a 32 letras minúsculas, números, ponto, traço ou sublinhado');
/** E-mail da conta e do convite: sem espaços nas pontas, minúsculo, até 254 e só ASCII (o `z.email()` recusa acento). */
export const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Como a conta aparece em listas e resumos: o usuário, senão o e-mail (toda conta tem ao menos um dos dois). */
export const accountLabel = (a: { username: string | null; email: string | null }): string => a.username ?? a.email ?? '';

/** Nome mostrado: até 32, porque vira o apelido nas salas. */
export const DisplayNameSchema = z.string().trim().min(1).max(32);
export const RoleNameSchema = z.string().trim().min(1).max(64);

const id = z.number().int().positive();
const RoleRefSchema = z.object({ id, slug: z.string(), name: z.string() });

/** Conta da sessão como a API devolve: nunca traz hash nem token. */
export const SessionAccountSchema = z.object({
  id,
  username: z.string().nullable(),
  email: z.string().nullable(),
  /** vira o apelido nas salas */
  displayName: z.string(),
  role: RoleRefSchema,
  permissions: z.array(PermissionSchema),
  mustChangePassword: z.boolean(),
});
export type SessionAccount = z.infer<typeof SessionAccountSchema>;

/** Conta no cadastro da administração: nunca traz hash nem token. */
export const AccountSchema = z.object({
  id,
  username: z.string().nullable(),
  email: z.string().nullable(),
  displayName: z.string(),
  role: RoleRefSchema,
  mustChangePassword: z.boolean(),
  /** nula: conta ligada */
  disabledAt: z.string().datetime().nullable(),
  lastLoginAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type Account = z.infer<typeof AccountSchema>;

/** `system`: `admin` e `user`, que não se apagam nem se renomeiam (e o `admin` tem sempre todas as permissões). */
export const RoleSchema = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  system: z.boolean(),
  /** na ordem de PERMISSIONS */
  permissions: z.array(PermissionSchema),
  /** contas no cargo, desligadas inclusive: com alguma, o cargo não se apaga */
  accountCount: z.number().int().nonnegative(),
});
export type Role = z.infer<typeof RoleSchema>;

/** Sessão aberta, para a administração: sem token nem hash. `current`: a de quem pediu. */
export const OpenSessionSchema = z.object({
  id,
  account: z.object({ id, username: z.string().nullable(), email: z.string().nullable(), displayName: z.string() }),
  createdAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type OpenSession = z.infer<typeof OpenSessionSchema>;

/** Sessão da própria conta, para a página "Minha conta": a de OpenSession sem a conta (é sempre a de quem pede). */
export const MySessionSchema = OpenSessionSchema.omit({ account: true });
export type MySession = z.infer<typeof MySessionSchema>;

export const InviteStateSchema = z.enum(['pending', 'used', 'expired', 'revoked']);
export type InviteState = z.infer<typeof InviteStateSchema>;

/** Convite como a lista o devolve: nunca traz o token nem o hash dele. `invitedBy`: nome mostrado de quem convidou (nulo se a conta foi apagada). */
export const InviteSchema = z.object({
  id,
  email: z.string(),
  /** nulo se o cargo foi apagado */
  role: RoleRefSchema.nullable(),
  invitedBy: z.string().nullable(),
  state: InviteStateSchema,
  expiresAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  usedAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
});
export type Invite = z.infer<typeof InviteSchema>;

/** Convite recém-criado: o token sai só aqui, uma vez (a tela monta `<origem>/convite#<token>`). */
export const CreatedInviteSchema = z.object({ invite: InviteSchema, token: z.string() });
/** Link de redefinição recém-gerado: o token sai só aqui, uma vez (a tela monta `<origem>/redefinir#<token>`). */
export const ResetLinkSchema = z.object({ token: z.string(), expiresAt: z.string().datetime() });

/** Resposta única para todo convite que não vale (desconhecido, vencido, usado, revogado, e-mail que virou conta, cargo recusado). */
export const INVITE_INVALID = 'Este convite não vale mais. Peça outro a quem te convidou.';
/** Resposta única para todo link de redefinição que não vale (desconhecido, vencido, usado, revogado, conta desligada). */
export const RESET_INVALID = 'Este link de redefinição não vale mais. Peça outro a quem administra o Friend Cine.';

/** Configuração: chave do registro SETTINGS com o valor atual (o padrão, se nada foi gravado). */
export const SettingSchema = z.object({
  key: z.string(),
  description: z.string(),
  value: z.unknown(),
  defaultValue: z.unknown(),
  /** nulos enquanto vale o padrão */
  updatedAt: z.string().datetime().nullable(),
  /** nome mostrado de quem gravou; nulo também se a conta foi apagada */
  updatedBy: z.string().nullable(),
});
export type Setting = z.infer<typeof SettingSchema>;

export interface SettingDef {
  schema: z.ZodType;
  default: unknown;
  description: string;
}

/**
 * Chaves válidas da tabela `settings`: chave → schema do valor, padrão e descrição. A API recusa chave fora daqui e valor
 * que o schema não aceita. Vazio por enquanto: a primeira a entrar é a regra das versões automáticas (desligada por padrão),
 * junto com o código que a lê.
 */
export const SETTINGS: Readonly<Record<string, SettingDef>> = {};
