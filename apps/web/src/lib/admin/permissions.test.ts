import { PERMISSIONS } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { PERMISSION_GROUPS, PERMISSION_INFO, permissionSummary } from './permissions';

describe('permissões na tela de Cargos', () => {
  it('toda permissão tem nome e frase, e o nome não se repete', () => {
    for (const p of PERMISSIONS) {
      expect(PERMISSION_INFO[p].label, p).not.toBe('');
      expect(PERMISSION_INFO[p].text, p).toMatch(/\.$/);
    }
    expect(new Set(PERMISSIONS.map((p) => PERMISSION_INFO[p].label)).size).toBe(PERMISSIONS.length);
  });
  it('os grupos cobrem cada permissão uma vez só', () => {
    expect(PERMISSION_GROUPS.flatMap((g) => g.items).sort()).toEqual([...PERMISSIONS].sort());
  });
  it('o resumo usa os nomes na ordem da lista', () => {
    expect(permissionSummary([])).toBe('Nenhuma permissão');
    expect(permissionSummary([...PERMISSIONS])).toBe('Todas as permissões');
    expect(permissionSummary(['queue.manage'])).toBe('Fila');
    expect(permissionSummary(['queue.manage', 'catalog.write'])).toBe('Catálogo e Fila');
    expect(permissionSummary(['queue.manage', 'catalog.write', 'media.manage'])).toBe('Catálogo, Mídia e Fila');
  });
});
