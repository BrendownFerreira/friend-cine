import type { AgeRatingSource } from '@friend-cine/shared';

const STATUS: Record<string, string> = {
  Released: 'Lançado',
  Ended: 'Encerrada',
  'Returning Series': 'Em exibição',
  Canceled: 'Cancelada',
  'In Production': 'Em produção',
  'Post Production': 'Em pós-produção',
  Planned: 'Planejado',
  Rumored: 'Anunciado',
  Pilot: 'Piloto',
};
/** Situação do TMDB na tela; a que não conhecemos aparece crua, melhor que sumir. */
export const statusLabel = (status: string): string => STATUS[status] ?? status;

const one = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = new Intl.NumberFormat('pt-BR');
/** "7,8" e "1.234 votos"; sem voto nenhum, a nota do TMDB é 0 e não diz nada. */
export function formatVotes(average: number | null, count: number | null): { score: string; votes: string } | null {
  if (average === null || !count) return null;
  return { score: one.format(average), votes: `${int.format(count)} ${count === 1 ? 'voto' : 'votos'}` };
}

// UTC: 'AAAA-MM-DD' é meia-noite UTC, e em fuso negativo mostraria o dia anterior
const longDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
/** "1 de março de 2021"; data que não existe (o Date rola 2021-02-30 para março) não aparece. */
export function formatReleaseDate(iso: string): string | null {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : longDate.format(d);
}

const regions = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
/** Nomes dos países em pt-BR; código que o navegador não reconhece fica como veio. */
export const countryNames = (codes: string[]): string[] =>
  codes.map((c) => {
    try {
      return regions.of(c) ?? c;
    } catch {
      return c;
    }
  });

/** O que vem depois do item `i` de `n` numa lista em português: ", " no meio, " e " antes do último, nada no fim. */
export const listSep = (i: number, n: number): string => (i >= n - 1 ? '' : i === n - 2 ? ' e ' : ', ');
/** "A", "A e B", "A, B e C". */
export const joinNames = (names: string[]): string => names.map((x, i) => x + listSep(i, names.length)).join('');

const SOURCE: Record<AgeRatingSource, string> = { br: 'Classificação do Brasil', us: 'Aproximada, pela classificação dos EUA', manual: 'Escolhida à mão' };
export const ratingSourceText = (s: AgeRatingSource): string => SOURCE[s];
