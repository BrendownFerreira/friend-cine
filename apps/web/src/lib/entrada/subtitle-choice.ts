import type { IncomingSubtitleSchema } from '@friend-cine/shared';
import type { z } from 'zod';
import { languageName } from '../editor/tracks';

export type IncomingSubtitle = z.infer<typeof IncomingSubtitleSchema>;

/** As legendas que já vêm marcadas: as que casam com o vídeo pelo nome e ainda não foram usadas em outro lugar. */
export const defaultSubtitleIds = (subs: IncomingSubtitle[]): number[] => subs.filter((s) => s.paired && !s.usedIn).map((s) => s.fileId);

/** Nota ao lado da legenda; null quando não há o que dizer. */
export const subtitleNote = (s: IncomingSubtitle): string | null => (s.usedIn ? `Já usada em ${s.usedIn}` : null);

export const languageLabel = (code: string): string => (code === 'und' ? 'Idioma não identificado' : languageName(code));
