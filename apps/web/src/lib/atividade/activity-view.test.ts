import { describe, expect, it } from 'vitest';
import { changedFields, dayLabel, sentence } from './activity-view';

describe('activity-view', () => {
  it('monta a frase em português a partir de entidade e ação', () => {
    expect(sentence({ actor: 'Ana', entity: 'incoming', action: 'discard' })).toBe('Ana descartou o arquivo da entrada');
    expect(sentence({ actor: 'Dono', entity: 'version', action: 'activate' })).toBe('Dono ativou a versão');
  });
  it('rotula Hoje, Ontem e datas antigas', () => {
    const now = new Date(2026, 11, 5, 12);
    expect(dayLabel(new Date(2026, 11, 5, 8).toISOString(), now)).toBe('Hoje');
    expect(dayLabel(new Date(2026, 11, 4, 23).toISOString(), now)).toBe('Ontem');
    expect(dayLabel(new Date(2026, 10, 20, 9).toISOString(), now)).toContain('20 de novembro');
  });
  it('mostra só os campos que mudaram', () => {
    expect(changedFields({ year: 2018, name: 'A' }, { year: 2019, name: 'A' })).toEqual([{ field: 'year', before: 2018, after: 2019 }]);
    expect(changedFields(null, { name: 'Sala' })).toEqual([{ field: 'name', before: undefined, after: 'Sala' }]);
    expect(changedFields({ a: 1 }, { a: 1 })).toEqual([]);
  });
});
