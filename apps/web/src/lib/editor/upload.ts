import { UPLOAD_PATH, UploadMetadataSchema, type UploadMetadata } from '@friend-cine/shared';
import { Upload } from 'tus-js-client';

export type UploadHandlers = {
  onProgress?: (sent: number, total: number) => void;
  onSuccess?: () => void;
  onError?: (message: string) => void;
};

/** Valida os metadados antes de qualquer conexão; inválido lança. */
export function buildUploadMetadata(input: UploadMetadata): UploadMetadata {
  return UploadMetadataSchema.parse(input);
}

/** Envia o arquivo por tus em UPLOAD_PATH (retoma sozinho depois de queda). `cancel` interrompe o envio. */
export function startUpload(file: File, meta: UploadMetadata, handlers: UploadHandlers): { cancel: () => void } {
  const checked = buildUploadMetadata(meta);
  // tus só carrega texto nos metadados
  const metadata = Object.fromEntries(Object.entries(checked).map(([k, v]) => [k, String(v)]));
  const upload = new Upload(file, {
    endpoint: UPLOAD_PATH,
    metadata,
    retryDelays: [0, 1000, 3000],
    onProgress: (sent, total) => handlers.onProgress?.(sent, total),
    onSuccess: () => handlers.onSuccess?.(),
    onError: () => handlers.onError?.('O envio falhou. Confira a conexão com o servidor e tente de novo.'),
  });
  upload.start();
  return { cancel: () => void upload.abort() };
}
