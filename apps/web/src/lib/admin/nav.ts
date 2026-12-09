import type { Permission, SessionAccount } from '@friend-cine/shared';
import type { IconName } from '../ui/Icon.svelte';

export type NavItem = { href: string; label: string; icon: IconName; /** vale quem tiver qualquer uma; sem lista, qualquer sessão */ permissions?: Permission[] };

/** Itens da moldura do /admin, na ordem do desenho. Os endereços são os finais: as telas chegam nas etapas seguintes. */
export const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'Painel', icon: 'home' },
  { href: '/admin/entrada', label: 'Entrada', icon: 'inbox', permissions: ['incoming.manage', 'torrent.manage'] },
  { href: '/admin/fila', label: 'Fila', icon: 'queue', permissions: ['queue.manage'] },
  { href: '/admin/titulos', label: 'Títulos', icon: 'play', permissions: ['catalog.write', 'media.manage'] },
  { href: '/admin/colecoes', label: 'Coleções', icon: 'grid', permissions: ['collections.manage'] },
  { href: '/admin/classificacao', label: 'Classificação', icon: 'manage', permissions: ['classification.manage'] },
  { href: '/admin/atividade', label: 'Atividade', icon: 'activity', permissions: ['activity.read'] },
  { href: '/admin/contas', label: 'Contas', icon: 'user', permissions: ['accounts.manage'] },
  { href: '/admin/convites', label: 'Convites', icon: 'mail', permissions: ['invites.manage'] },
  { href: '/admin/cargos', label: 'Cargos', icon: 'lock', permissions: ['accounts.manage'] },
  { href: '/admin/sessoes', label: 'Sessões', icon: 'rooms', permissions: ['accounts.manage'] },
  { href: '/admin/configuracao', label: 'Configuração', icon: 'gear', permissions: ['settings.manage'] },
];

const allows = (account: SessionAccount, item: NavItem) => !item.permissions || item.permissions.some((p) => account.permissions.includes(p));

export const visibleNav = (account: SessionAccount | null | undefined): NavItem[] => (account ? ADMIN_NAV.filter((i) => allows(account, i)) : []);

/** O painel só é o item atual em /admin exato; os outros valem também para as subpáginas. */
export const isCurrent = (path: string, href: string) => (href === '/admin' ? path === '/admin' || path === '/admin/' : path === href || path.startsWith(`${href}/`));

/** A conta pode abrir este endereço? Vale a regra do item da navegação a que ele pertence (o editor segue a lista de Títulos); endereço fora da navegação e o painel só pedem sessão. */
export const canOpen = (account: SessionAccount, path: string): boolean => {
  const item = ADMIN_NAV.find((i) => i.href !== '/admin' && isCurrent(path, i.href));
  return !item || allows(account, item);
};

/** Tem alguma tela no /admin além do painel, ou o próprio painel por `server.read` (o bloco de saúde)? Quem não tem fica fora da Administração. */
export const hasAdminArea = (account: SessionAccount | null | undefined): boolean =>
  !!account && (account.permissions.includes('server.read') || visibleNav(account).some((i) => i.href !== '/admin'));
