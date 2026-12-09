import { describe, expect, it } from 'vitest';
import { kindOf, parseDraft, sameValue, showValue, toDraft } from './settings-value';

describe('valor de configuração', () => {
  it('o tipo vem do padrão, ou do valor se o padrão é nulo', () => {
    expect(kindOf({ defaultValue: false, value: true })).toBe('boolean');
    expect(kindOf({ defaultValue: 3, value: 4 })).toBe('number');
    expect(kindOf({ defaultValue: 'a', value: 'b' })).toBe('string');
    expect(kindOf({ defaultValue: { a: 1 }, value: {} })).toBe('json');
    expect(kindOf({ defaultValue: null, value: 7 })).toBe('number');
    expect(kindOf({ defaultValue: null, value: null })).toBe('json');
  });
  it('número: vazio e texto não valem', () => {
    expect(parseDraft('number', '12.5')).toEqual({ value: 12.5 });
    expect(parseDraft('number', '0')).toEqual({ value: 0 });
    expect(parseDraft('number', ' 1,5 ')).toEqual({ value: 1.5 });
    expect(parseDraft('number', '  ')).toHaveProperty('error');
    expect(parseDraft('number', 'abc')).toHaveProperty('error');
  });
  it('JSON: valida antes de enviar', () => {
    expect(parseDraft('json', '{"a":[1,2]}')).toEqual({ value: { a: [1, 2] } });
    expect(parseDraft('json', 'null')).toEqual({ value: null });
    expect(parseDraft('json', '{a:1}')).toHaveProperty('error');
    expect(parseDraft('json', '')).toHaveProperty('error');
  });
  it('texto vale como está, inclusive vazio', () => {
    expect(parseDraft('string', '')).toEqual({ value: '' });
  });
  it('mostra o valor e compara', () => {
    expect(toDraft('json', { a: 1 })).toBe('{\n  "a": 1\n}');
    expect(toDraft('number', 5)).toBe('5');
    expect(showValue(true)).toBe('ligado');
    expect(showValue('x')).toBe('"x"');
    expect(showValue([1])).toBe('[1]');
    expect(sameValue({ a: 1 }, { a: 1 })).toBe(true);
    expect(sameValue(1, '1')).toBe(false);
  });
});
