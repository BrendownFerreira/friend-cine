import type { IncomingSubtitleSchema } from '@friend-cine/shared';
import type { z } from 'zod';
import { languageName } from '../editor/tracks';

export type IncomingSubtitle = z.infer<typeof IncomingSubtitleSchema>;

/** As legendas que já vêm marcadas: as que casam com o vídeo pelo nome e ainda não foram usadas em outro lugar. */
export const defaultSubtitleIds = (subs: IncomingSubtitle[]): number[] => subs.filter((s) => s.paired && !s.usedIn).map((s) => s.fileId);

/** Nota ao lado da legenda; null quando não há o que dizer. */
export const subtitleNote = (s: IncomingSubtitle): string | null => (s.usedIn ? `Já usada em ${s.usedIn}` : null);

/** Depois de apagar o item `removedAt` de uma lista que ficou com `left` itens: o índice que recebe o foco (o seguinte, senão o anterior), ou null sem nenhum. */
export const focusAfterRemove = (left: number, removedAt: number): number | null => (left === 0 ? null : Math.min(removedAt, left - 1));

/** Apagar deu 404: outra aba já apagou a legenda, então ela sai da lista local (senão cada tentativa daria 404 de novo). */
export const withoutGone = <T extends { id: number }>(items: T[], id: number, status: number): T[] => (status === 404 ? items.filter((x) => x.id !== id) : items);

export const languageLabel = (code: string): string => (code === 'und' ? 'Idioma não identificado' : languageName(code));
