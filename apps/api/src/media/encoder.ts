import type { Config } from '../config.js';
import { runFfmpeg } from './ffmpeg.js';

export type Encoder = 'nvenc' | 'qsv' | 'amf' | 'videotoolbox' | 'vaapi' | 'cpu';

const VAAPI_DEVICE = '/dev/dri/renderD128';

/** Ordem do §7.2, só os que existem na plataforma. */
export function candidates(platform: NodeJS.Platform = process.platform): Encoder[] {
  if (platform === 'win32') return ['nvenc', 'qsv', 'amf'];
  if (platform === 'darwin') return ['videotoolbox'];
  return ['nvenc', 'qsv', 'vaapi'];
}

/** Argumentos de entrada/filtro que o codificador exige antes dos quadros (VAAPI sobe o quadro para a GPU). */
export function encoderUpload(enc: Encoder): { input: string[]; filter: string | null } {
  if (enc === 'vaapi') return { input: ['-vaapi_device', VAAPI_DEVICE], filter: 'format=nv12,hwupload' };
  return { input: [], filter: null };
}

/**
 * Perfil H.264 de alta qualidade por codificador. `q` segue a escala do NVENC (-cq 19 = original, 23 = 360p);
 * os demais recebem o equivalente aproximado.
 * shortcut: só o NVENC foi medido na máquina de referência; QSV/AMF/VideoToolbox/VAAPI usam valores de documentação, ajustar quando houver aparelho para medir.
 */
export function encoderArgs(enc: Encoder, q: number): string[] {
  switch (enc) {
    case 'nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', String(q), '-b:v', '0',
        '-spatial-aq', '1', '-temporal-aq', '1', '-rc-lookahead', '32', '-bf', '3', '-b_ref_mode', 'middle',
        '-profile:v', 'high', '-no-scenecut', '1'];
    case 'qsv':
      return ['-c:v', 'h264_qsv', '-preset', 'veryslow', '-global_quality', String(q), '-look_ahead', '1',
        '-profile:v', 'high'];
    case 'amf':
      return ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q + 2),
        '-qp_b', String(q + 4), '-profile:v', 'high'];
    case 'videotoolbox':
      // escala 1–100, maior é melhor: cq 19 ≈ 70, cq 23 ≈ 58
      return ['-c:v', 'h264_videotoolbox', '-q:v', String(Math.round(127 - 3 * q)), '-profile:v', 'high'];
    case 'vaapi':
      return ['-c:v', 'h264_vaapi', '-qp', String(q), '-profile:v', 'high'];
    case 'cpu':
      // §7.2: libx264 -preset slow -crf 18 na original; posições menores sobem junto
      return ['-c:v', 'libx264', '-preset', 'slow', '-crf', String(q - 1), '-profile:v', 'high', '-sc_threshold', '0'];
  }
}

/** Codificação real de 0,2 s: a lista de encoders diz o que foi compilado, não o que a máquina tem. */
async function works(enc: Encoder): Promise<boolean> {
  const up = encoderUpload(enc);
  try {
    await runFfmpeg([...up.input, '-f', 'lavfi', '-i', 'color=black:s=256x144:d=0.2',
      ...(up.filter ? ['-vf', up.filter] : ['-pix_fmt', 'yuv420p']), ...encoderArgs(enc, 23), '-f', 'null', '-']);
    return true;
  } catch {
    return false;
  }
}

export async function detectEncoder(
  setting: Config['HW_ENCODER'],
  test: (enc: Encoder) => Promise<boolean> = works,
  platform: NodeJS.Platform = process.platform,
): Promise<Encoder> {
  if (setting !== 'auto') return setting; // forçado: o dono sabe o que tem
  for (const enc of candidates(platform)) if (await test(enc)) return enc;
  return 'cpu';
}
