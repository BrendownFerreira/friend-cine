import { describe, expect, it } from 'vitest';
import { canControl } from '../src/index.js';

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
