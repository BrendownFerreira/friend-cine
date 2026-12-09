// Configuração da API para falar com o servidor de mídia (apps/media). Nomes do desenho
// (docs/design/2026-12-09-midia-pelo-servidor-go-design.md): a chave e o token são os mesmos valores do .env da peça.
// Mensagens de erro nomeiam a variável, nunca o valor.
import { HOUR, type SigningKey } from './token.js';

export interface MediaConfig {
  /** endereço interno dos dados do Go, para o repasse de /s/* (sem barra final) */
  url: string;
  /** endereço do canal de controle do Go (sem barra final) */
  controlUrl: string;
  controlToken: string;
  signingKey: SigningKey;
  /** duração mínima do link, em segundos; a validade sai arredondada para a hora cheia */
  linkTtlS: number;
  /** null: links relativos, a API repassa; preenchido: links absolutos nesse endereço (sem barra final) */
  publicUrl: string | null;
}

const MIN_SECRET = 32; // o mesmo mínimo do Go
const MIN_TTL_S = 60;
// a revogação vai até a maior validade emitida (agora + duração + até 1 h de arredondamento) mais 1 h de folga (o link assinado
// logo depois cai na hora seguinte, gate.ts) e o Go recusa revogar além de 30 dias; os 5 min a menos são a renovação da sessão
// (30 dias, regravados no máximo a cada 5 min, auth/sessions.ts): com eles o link nunca vale além do fim da sessão que o pediu,
// e a sessão que vence por tempo não precisa de revogação
const MAX_TTL_S = 30 * 86400 - 2 * HOUR - 300;
const REQUIRED = ['MEDIA_URL', 'MEDIA_CONTROL_URL', 'MEDIA_CONTROL_TOKEN', 'MEDIA_SIGNING_KEY'] as const;

/** null quando nenhuma das obrigatórias está preenchida (a API sobe sem vídeo); configuração pela metade ou inválida lança */
export function loadMediaConfig(env: Record<string, string | undefined> = process.env): MediaConfig | null {
  const get = (name: string) => (env[name]?.trim() ? env[name]! : '');
  if (REQUIRED.every((n) => !get(n))) return null;

  const erros: string[] = [];
  const falha = (name: string, motivo: string) => erros.push(`${name}: ${motivo}`);
  for (const n of REQUIRED) if (!get(n)) falha(n, 'obrigatória quando o servidor de mídia está configurado');

  const url = (name: string): string => {
    const v = get(name).trim();
    if (!v) return '';
    try {
      const u = new URL(v);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) return u.href.replace(/\/+$/, '');
    } catch {
      // cai na mensagem abaixo, que não repete o valor
    }
    falha(name, 'deve ser uma URL http ou https sem usuário nem senha');
    return '';
  };
  // segredos sem trim: o HMAC usa os bytes como vieram, igual ao Go
  const secret = (name: string): string => {
    const v = get(name);
    if (v && Buffer.byteLength(v, 'utf8') < MIN_SECRET) falha(name, `deve ter ao menos ${MIN_SECRET} bytes`);
    return v;
  };

  const config: MediaConfig = {
    url: url('MEDIA_URL'),
    controlUrl: url('MEDIA_CONTROL_URL'),
    controlToken: secret('MEDIA_CONTROL_TOKEN'),
    signingKey: { id: get('MEDIA_SIGNING_KEY_ID').trim() || '1', secret: secret('MEDIA_SIGNING_KEY') },
    linkTtlS: 21600,
    publicUrl: url('MEDIA_PUBLIC_URL') || null,
  };
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(config.signingKey.id)) falha('MEDIA_SIGNING_KEY_ID', 'deve casar [A-Za-z0-9_-]{1,32}');
  const ttl = get('MEDIA_LINK_TTL_S').trim();
  if (ttl) {
    config.linkTtlS = /^[0-9]+$/.test(ttl) ? Number(ttl) : NaN;
    if (!(config.linkTtlS >= MIN_TTL_S && config.linkTtlS <= MAX_TTL_S)) {
      falha('MEDIA_LINK_TTL_S', `deve ser um inteiro de segundos entre ${MIN_TTL_S} e ${MAX_TTL_S}`);
    }
  }

  if (erros.length) throw new Error(`Configuração do servidor de mídia:\n${erros.join('\n')}`);
  return config;
}
