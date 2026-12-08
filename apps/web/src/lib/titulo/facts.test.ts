import { describe, expect, it } from 'vitest';
import { countryNames, formatReleaseDate, formatVotes, joinNames, listSep, ratingSourceText, statusLabel } from './facts';

describe('statusLabel', () => {
  it('traduz as situações do TMDB', () => {
    expect(
      ['Released', 'Ended', 'Returning Series', 'Canceled', 'In Production', 'Post Production', 'Planned', 'Rumored', 'Pilot'].map(statusLabel),
    ).toEqual(['Lançado', 'Encerrada', 'Em exibição', 'Cancelada', 'Em produção', 'Em pós-produção', 'Planejado', 'Anunciado', 'Piloto']);
  });
  it('situação desconhecida mostra o texto cru', () => {
    expect(statusLabel('Something New')).toBe('Something New');
  });
});

describe('formatVotes', () => {
  it('nota com uma casa e votos com milhar, em pt-BR', () => {
    expect(formatVotes(7.83, 1234)).toEqual({ score: '7,8', votes: '1.234 votos' });
    expect(formatVotes(8, 1)).toEqual({ score: '8,0', votes: '1 voto' });
  });
  it('sem nota ou sem votos não há o que mostrar', () => {
    expect(formatVotes(null, 10)).toBeNull();
    expect(formatVotes(0, 0)).toBeNull();
    expect(formatVotes(6.5, null)).toBeNull();
  });
});

describe('formatReleaseDate', () => {
  it('por extenso, sem voltar um dia em fuso negativo', () => {
    expect(formatReleaseDate('2021-03-01')).toBe('1 de março de 2021');
    expect(formatReleaseDate('2019-12-31')).toBe('31 de dezembro de 2019');
  });
  it('data inválida não aparece', () => {
    expect(formatReleaseDate('2021-13-45')).toBeNull();
  });
});

describe('countryNames', () => {
  it('nomes em pt-BR, na ordem recebida', () => {
    expect(countryNames(['BR', 'US', 'JP'])).toEqual(['Brasil', 'Estados Unidos', 'Japão']);
  });
  it('código que o navegador não reconhece fica como veio', () => {
    expect(countryNames(['??'])).toEqual(['??']);
  });
});

describe('joinNames e listSep', () => {
  it('um, dois e três nomes no jeito do português', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['Ana'])).toBe('Ana');
    expect(joinNames(['Ana', 'Beto'])).toBe('Ana e Beto');
    expect(joinNames(['Ana', 'Beto', 'Caio'])).toBe('Ana, Beto e Caio');
  });
  it('o separador de cada posição, para listas de links', () => {
    expect([0, 1, 2, 3].map((i) => listSep(i, 4))).toEqual([', ', ', ', ' e ', '']);
  });
});

describe('ratingSourceText', () => {
  it('a origem por extenso', () => {
    expect(ratingSourceText('br')).toBe('Classificação do Brasil');
    expect(ratingSourceText('us')).toBe('Aproximada, pela classificação dos EUA');
    expect(ratingSourceText('manual')).toBe('Escolhida à mão');
  });
});
