import { UPLOAD_PATH } from './upload.js';

/**
 * Convenção de caminhos: o banco guarda caminhos RELATIVOS (a DATA_DIR/media ou DATA_DIR/images);
 * a API só expõe URLs que começam por estes prefixos (ou null). Caminho absoluto nunca sai.
 * A mídia sai só por link assinado, `/s/<token>/<caminho>`, que a API repassa ao servidor de mídia.
 */
export const MEDIA_PREFIX = '/s';
export const IMAGES_PREFIX = '/images';

/** Tudo que pertence ao backend: o servidor responde 404 JSON aqui e o proxy do dev encaminha para ele. */
export const BACKEND_PREFIXES = ['/api', MEDIA_PREFIX, IMAGES_PREFIX, UPLOAD_PATH, '/socket.io'] as const;
