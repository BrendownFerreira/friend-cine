import { describe, expect, it } from 'vitest';
import type { Activity } from '@friend-cine/shared';
import { changedFields, dayLabel, formatValue, groupByDay, sentence } from './activity-view';

describe('activity-view', () => {
  it('monta a frase em português a partir de entidade e ação', () => {
    expect(sentence({ actor: 'Ana', entity: 'incoming', action: 'discard' })).toBe('Ana descartou o arquivo da entrada');
    expect(sentence({ actor: 'Dono', entity: 'version', action: 'activate' })).toBe('Dono ativou a versão');
    expect(sentence({ actor: 'Ana', entity: 'collection', action: 'create' })).toBe('Ana criou a coleção');
    expect(sentence({ actor: 'Ana', entity: 'category', action: 'create' })).toBe('Ana criou a categoria');
    expect(sentence({ actor: 'Dono', entity: 'genre', action: 'update' })).toBe('Dono editou o gênero');
    expect(sentence({ actor: 'Beto', entity: 'tag', action: 'delete' })).toBe('Beto apagou a tag');
    expect(sentence({ actor: 'Dono', entity: 'session', action: 'login' })).toBe('Dono iniciou a sessão');
    expect(sentence({ actor: 'Dono', entity: 'session', action: 'logout' })).toBe('Dono encerrou a sessão');
    expect(sentence({ actor: 'Dono', entity: 'account', action: 'create' })).toBe('Dono criou a conta');
    expect(sentence({ actor: 'Dono', entity: 'role', action: 'update' })).toBe('Dono editou o cargo');
    expect(sentence({ actor: 'Dono', entity: 'setting', action: 'update' })).toBe('Dono editou a configuração');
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
  it('formata o valor: coleções pelo nome, lista de texto, vazio e booleano', () => {
    expect(formatValue([{ id: 1, name: 'Saga A' }, { id: 2, name: 'Saga B' }])).toBe('Saga A, Saga B');
    expect(formatValue(['Drama', 'Drama'])).toBe('Drama, Drama');
    expect(formatValue([])).toBe('nada');
    expect(formatValue(null)).toBe('nada');
    expect(formatValue(true)).toBe('sim');
    expect(formatValue(2019)).toBe('2019');
  });
  it('agrupa por dia do mais novo ao mais antigo, mesmo com a lista fora de ordem', () => {
    const at = (iso: string) => ({ at: iso }) as Activity;
    const now = new Date('2026-12-06T12:00:00');
    const groups = groupByDay([at('2026-12-04T10:00:00'), at('2026-12-06T09:00:00'), at('2026-12-05T09:00:00'), at('2026-12-06T11:00:00')], now);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([['Hoje', 2], ['Ontem', 1], [groups[2]!.label, 1]]);
    expect(groups[0]!.items[0]!.at).toBe('2026-12-06T11:00:00');
  });
});
