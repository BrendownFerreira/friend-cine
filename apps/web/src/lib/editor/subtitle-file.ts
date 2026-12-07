// Texto de uma legenda enviada: UTF-8 estrito; se não for, windows-1252 (o comum em .srt antigo). O BOM sai.
export function decodeSubtitle(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
