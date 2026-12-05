import { z } from 'zod';
import { Slot } from '../domain/enums.js';

/** Endpoint tus. Não é JSON, por isso fica fora de `routes`. */
export const UPLOAD_PATH = '/uploads';

const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

/** Metadados do tus: todos os valores chegam como texto. */
export const UploadMetadataSchema = z
  .object({
    filename: z.string().min(1),
    playableId: z.coerce.number().int().positive().optional(),
    slot: Slot.exclude(['original']).optional(),
    replaceOriginal: bool.optional(),
  })
  .refine((m) => !(m.slot !== undefined && m.replaceOriginal === true), {
    message: 'slot e replaceOriginal não podem vir juntos',
  })
  .refine((m) => (m.slot === undefined && m.replaceOriginal !== true) || m.playableId !== undefined, {
    message: 'slot e replaceOriginal exigem playableId',
  });
export type UploadMetadata = z.infer<typeof UploadMetadataSchema>;

/** HLS master montado na hora; sem `sourceId` vale a fonte original. */
export function masterPath(playableId: number, sourceId?: number): string {
  return sourceId === undefined
    ? `/api/v1/playables/${playableId}/master.m3u8`
    : `/api/v1/playables/${playableId}/sources/${sourceId}/master.m3u8`;
}
