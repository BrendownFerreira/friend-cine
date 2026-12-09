import { z } from 'zod';

/** Itens por pedido de `syncProgress`, em cada uma das duas listas: acima, 400 `VALIDATION`. */
export const PROGRESS_BATCH_MAX = 200;

const id = z.number().int().positive();

/**
 * O progresso da conta num vídeo. `watchedAt`: quando a pessoa assistiu (ordena a faixa "continuar assistindo");
 * `changedAt`: quando o registro mudou (decide qual lado vence, o mais recente). Ambos em ISO.
 */
export const WatchProgressSchema = z.object({
  playableId: id,
  titleId: id,
  position: z.number().finite().min(0),
  duration: z.number().finite().positive().nullable(),
  finished: z.boolean(),
  watchedAt: z.string().datetime(),
  changedAt: z.string().datetime(),
});
export type WatchProgress = z.infer<typeof WatchProgressSchema>;

/** O que o navegador manda: o título sai do vídeo, no servidor, nunca do pedido. */
export const WatchProgressInputSchema = WatchProgressSchema.omit({ titleId: true });

/** Título tirado da lista de continuar assistindo; `hiddenAt` nulo: devolvido à lista. */
export const WatchHiddenSchema = z.object({ titleId: id, hiddenAt: z.string().datetime().nullable(), changedAt: z.string().datetime() });
export type WatchHidden = z.infer<typeof WatchHiddenSchema>;

/** O estado devolvido por GET e PUT. `now`: a hora do servidor ao responder (ISO); o navegador guarda a diferença para o relógio dele e carimba na hora do servidor. */
export const ProgressStateSchema = z.object({ items: z.array(WatchProgressSchema), hidden: z.array(WatchHiddenSchema), now: z.string().datetime() });
export type ProgressState = z.infer<typeof ProgressStateSchema>;

export const ProgressBatchSchema = z.object({
  items: z.array(WatchProgressInputSchema).max(PROGRESS_BATCH_MAX).default([]),
  hidden: z.array(WatchHiddenSchema).max(PROGRESS_BATCH_MAX).default([]),
});
export type ProgressBatch = z.input<typeof ProgressBatchSchema>;
