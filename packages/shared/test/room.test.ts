import { describe, expect, it } from 'vitest';
import { canControl, mergeSuggestion } from '../src/index.js';

const dono = { id: 'd', owner: true };
const bia = { id: 'b', owner: false };

describe('canControl', () => {
  it('controles liberados: todos controlam', () => {
    expect(canControl({ controlsOpen: true }, [dono, bia], 'b')).toBe(true);
  });
  it('travados com o dono na sala: só o dono', () => {
    expect(canControl({ controlsOpen: false }, [dono, bia], 'd')).toBe(true);
    expect(canControl({ controlsOpen: false }, [dono, bia], 'b')).toBe(false);
    expect(canControl({ controlsOpen: false }, [dono, bia], null)).toBe(false);
  });
  it('travados sem o dono na sala: todos, para a sala não ficar presa', () => {
    expect(canControl({ controlsOpen: false }, [bia], 'b')).toBe(true);
  });
});

describe('mergeSuggestion', () => {
  const s = (playableId: number, nickname = 'Ana') => ({ playableId, nickname });

  it('soma ao fim sem mudar a lista recebida', () => {
    const list = [s(1)];
    expect(mergeSuggestion(list, s(2))).toEqual([s(1), s(2)]);
    expect(list).toEqual([s(1)]);
  });

  it('a mesma sugestão não duplica: sai do lugar antigo e vai para o fim com o apelido novo', () => {
    expect(mergeSuggestion([s(1), s(2), s(3)], s(1, 'Bia'))).toEqual([s(2), s(3), s(1, 'Bia')]);
  });

  it('guarda no máximo 10: sai a mais antiga', () => {
    const ten = Array.from({ length: 10 }, (_, i) => s(i + 1));
    expect(mergeSuggestion(ten, s(11)).map((x) => x.playableId)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(mergeSuggestion(ten, s(3))).toHaveLength(10);
  });
});
