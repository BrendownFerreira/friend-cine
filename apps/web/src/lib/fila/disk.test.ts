import { GB } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { stripText } from './disk';

describe('stripText', () => {
  it('avisa com os dois números quando o livre está abaixo da reserva', () => {
    expect(stripText({ free: 6 * GB, reserve: 10 * GB })).toBe('Conversões paradas: pouco espaço no disco (6 GB livres, reserva de 10 GB).');
  });
  it('some no limite, acima da reserva e sem leitura', () => {
    expect(stripText({ free: 10 * GB, reserve: 10 * GB })).toBeNull();
    expect(stripText({ free: 50 * GB, reserve: 10 * GB })).toBeNull();
    expect(stripText({ free: null, reserve: 10 * GB })).toBeNull();
  });
  it('abaixo de 1 GB mostra a fração', () => {
    expect(stripText({ free: 0.4 * GB, reserve: 10 * GB })).toContain('0,4 GB livres');
  });
});
