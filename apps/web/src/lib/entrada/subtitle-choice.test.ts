import { describe, expect, it } from 'vitest';
// @vitest-environment jsdom
import { defaultSubtitleIds, focusAfterRemove, languageLabel, subtitleNote, withoutGone, type IncomingSubtitle } from './subtitle-choice';

const sub = (fileId: number, extra: Partial<IncomingSubtitle> = {}): IncomingSubtitle => ({ fileId, name: `s${fileId}.srt`, language: 'pt-BR', size: 100, paired: false, usedIn: null, ...extra });

describe('defaultSubtitleIds', () => {
  it('marca as do par que ainda não foram usadas', () => {
    const subs = [sub(1, { paired: true }), sub(2), sub(3, { paired: true, usedIn: 'T1:E1' }), sub(4, { paired: true })];
    expect(defaultSubtitleIds(subs)).toEqual([1, 4]);
  });
  it('lista vazia não marca nada', () => {
    expect(defaultSubtitleIds([])).toEqual([]);
  });
});

describe('subtitleNote', () => {
  it('avisa onde a legenda já foi usada', () => {
    expect(subtitleNote(sub(1, { usedIn: 'T1:E1' }))).toBe('Já usada em T1:E1');
  });
  it('sem uso, sem nota', () => {
    expect(subtitleNote(sub(1))).toBeNull();
  });
});

describe('withoutGone', () => {
  const items = [{ id: 1 }, { id: 2 }];
  it('404 tira o item da lista local', () => expect(withoutGone(items, 1, 404)).toEqual([{ id: 2 }]));
  it('outros erros mantêm a lista', () => {
    expect(withoutGone(items, 1, 500)).toBe(items);
    expect(withoutGone(items, 1, 409)).toBe(items);
  });
});

describe('focusAfterRemove', () => {
  it('o seguinte ocupa o lugar do apagado; apagando a última, vai a anterior; sem nenhum, null', () => {
    expect(focusAfterRemove(1, 0)).toBe(0); // apagou a primeira de duas
    expect(focusAfterRemove(2, 1)).toBe(1); // apagou a do meio de três: a seguinte
    expect(focusAfterRemove(1, 1)).toBe(0); // apagou a última de duas
    expect(focusAfterRemove(2, 0)).toBe(0); // apagou a primeira de três: a seguinte, não a anterior
    expect(focusAfterRemove(0, 0)).toBeNull();
  });
  it('sonda: foco em botão desabilitado não pega (por isso o busy cai antes de focar)', () => {
    document.body.innerHTML = '<button id="b" disabled></button><button id="c"></button>';
    document.getElementById('b')!.focus();
    expect(document.activeElement).toBe(document.body);
    document.getElementById('c')!.focus();
    expect(document.activeElement?.id).toBe('c');
  });
});

describe('languageLabel', () => {
  it('nomeia o idioma em português', () => {
    expect(languageLabel('en')).toBe('Inglês');
    expect(languageLabel('pt-BR')).toBe('Português (Brasil)');
  });
  it('und vira "Idioma não identificado"', () => {
    expect(languageLabel('und')).toBe('Idioma não identificado');
  });
});
