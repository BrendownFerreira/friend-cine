import type { SessionAccount } from '@friend-cine/shared';
import { PERMISSIONS } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, canOpen, hasAdminArea, isCurrent, visibleNav } from './nav';

const account = (permissions: SessionAccount['permissions']): SessionAccount => ({
  id: 1, username: 'a', email: null, displayName: 'A', role: { id: 1, slug: 'r', name: 'R' }, permissions, mustChangePassword: false,
});

describe('navegação do /admin', () => {
  it('sem sessão não há itens', () => {
    expect(visibleNav(null)).toEqual([]);
    expect(visibleNav(undefined)).toEqual([]);
  });
  it('todas as permissões veem todos os itens, na ordem do desenho', () => {
    expect(visibleNav(account([...PERMISSIONS])).map((i) => i.label)).toEqual(['Painel', 'Entrada', 'Fila', 'Títulos', 'Coleções', 'Classificação', 'Atividade', 'Contas', 'Convites', 'Cargos', 'Sessões', 'Configuração']);
  });
  it('cada item só aparece com a permissão dele', () => {
    expect(visibleNav(account([])).map((i) => i.label)).toEqual(['Painel']);
    expect(visibleNav(account(['queue.manage', 'activity.read'])).map((i) => i.label)).toEqual(['Painel', 'Fila', 'Atividade']);
    expect(visibleNav(account(['torrent.manage'])).map((i) => i.label)).toEqual(['Painel', 'Entrada']);
  });
  it('toda permissão, menos a do painel (server.read), abre ao menos um item', () => {
    for (const p of PERMISSIONS.filter((x) => x !== 'server.read')) expect(visibleNav(account([p])).length, p).toBeGreaterThan(1);
  });
  it('cada endereço abre só com a permissão da tela, e o editor segue a lista de Títulos', () => {
    expect(canOpen(account([]), '/admin')).toBe(true);
    expect(canOpen(account([]), '/admin/entrada')).toBe(false);
    expect(canOpen(account(['torrent.manage']), '/admin/entrada')).toBe(true);
    expect(canOpen(account(['media.manage']), '/admin/titulos')).toBe(true);
    expect(canOpen(account(['media.manage']), '/admin/titulos/7')).toBe(true);
    expect(canOpen(account(['collections.manage']), '/admin/titulos/7')).toBe(false);
    expect(canOpen(account(['collections.manage']), '/admin/colecoes/3')).toBe(true);
    expect(canOpen(account(['classification.manage']), '/admin/classificacao')).toBe(true);
    expect(canOpen(account(['queue.manage']), '/admin/atividade')).toBe(false);
    expect(canOpen(account([]), '/admin/tela-que-nao-existe')).toBe(true);
  });
  it('hasAdminArea: nenhuma permissão não tem área; server.read tem o painel; invites.manage tem Convites', () => {
    expect(hasAdminArea(account([]))).toBe(false);
    expect(hasAdminArea(account(['server.read']))).toBe(true);
    expect(hasAdminArea(account(['invites.manage']))).toBe(true);
    expect(hasAdminArea(null)).toBe(false);
    expect(hasAdminArea(undefined)).toBe(false);
  });
  it('item atual: o painel só em /admin exato', () => {
    expect(isCurrent('/admin', '/admin')).toBe(true);
    expect(isCurrent('/admin/fila', '/admin')).toBe(false);
    expect(isCurrent('/admin/titulos/7', '/admin/titulos')).toBe(true);
    expect(isCurrent('/admin/titulosx', '/admin/titulos')).toBe(false);
    expect(ADMIN_NAV.every((i) => i.href.startsWith('/admin'))).toBe(true);
  });
});
