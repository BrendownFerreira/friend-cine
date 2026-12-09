import { ACTOR_HEADER, ApiErrorSchema, UPLOAD_PATH, UploadMetadataSchema, encodeActor, type UploadMetadata } from '@friend-cine/shared';
import { get } from 'svelte/store';
import { Upload } from 'tus-js-client';
import { actorName } from '../auth/actor';

export type UploadHandlers = {
  onProgress?: (sent: number, total: number) => void;
  onSuccess?: () => void;
  onError?: (message: string) => void;
};

/** Valida os metadados antes de qualquer conexão; inválido lança. */
export function buildUploadMetadata(input: UploadMetadata): UploadMetadata {
  return UploadMetadataSchema.parse(input);
}

/** Mensagem do servidor (corpo { error: { message } } do contrato), se houver. */
function serverMessage(err: unknown): string | null {
  try {
    const body = (err as { originalResponse?: { getBody(): string } }).originalResponse?.getBody();
    const parsed = ApiErrorSchema.safeParse(JSON.parse(body ?? ''));
    return parsed.success ? parsed.data.error.message : null;
  } catch {
    return null;
  }
}

/**
 * Envia o arquivo por tus em UPLOAD_PATH. Retoma sozinho depois de queda e continua o envio anterior do mesmo arquivo.
 * `cancel` só interrompe (pausa, ou sair da tela): o parcial fica no servidor para retomar.
 * `discard` descarta o envio: termina no servidor e apaga o parcial.
 */
export function startUpload(file: File, meta: UploadMetadata, handlers: UploadHandlers): { cancel: () => void; discard: () => void } {
  const checked = buildUploadMetadata(meta);
  // tus só carrega texto nos metadados
  const metadata = Object.fromEntries(Object.entries(checked).map(([k, v]) => [k, String(v)]));
  const upload = new Upload(file, {
    endpoint: UPLOAD_PATH,
    metadata,
    headers: { [ACTOR_HEADER]: encodeActor(get(actorName)) },
    retryDelays: [0, 1000, 3000],
    // pedaços abaixo do limite de corpo do Cloudflare (100 MB no plano grátis): pelo túnel, um PATCH com o arquivo inteiro nunca chega
    chunkSize: 50 * 1024 ** 2,
    // a URL do envio fica guardada para o "Retomar"; quando termina, sai (arquivo igual enviado de novo começa do zero)
    storeFingerprintForResuming: true,
    removeFingerprintOnSuccess: true,
    onProgress: (sent, total) => handlers.onProgress?.(sent, total),
    onSuccess: () => handlers.onSuccess?.(),
    onError: (err) => handlers.onError?.(serverMessage(err) ?? 'O envio falhou. Confira a conexão com o servidor e tente de novo.'),
  });
  let stopped = false;
  void (async () => {
    try {
      const [previous] = await upload.findPreviousUploads();
      if (previous) upload.resumeFromPreviousUpload(previous);
    } catch {
      // sem armazenamento de URLs: envia do início
    }
    if (!stopped) upload.start();
  })();
  return {
    cancel: () => {
      stopped = true;
      void upload.abort();
    },
    discard: () => {
      stopped = true;
      void upload.abort(true).catch(() => undefined); // sem rede o parcial expira sozinho em 24 h
    },
  };
}
