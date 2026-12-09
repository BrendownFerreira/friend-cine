import { describe, expect, it } from 'vitest';
import { candidates, detectEncoder, type Encoder } from '../../src/media/encoder.js';
import { parseProgress } from '../../src/media/ffmpeg.js';
import { avc1, buildMaster } from '../../src/media/hls.js';
import { fitBox, isCopyable, planAudio, planPreview, planVideo, thumbsVtt } from '../../src/media/plan.js';
import { parseProbe, type VideoInfo } from '../../src/media/probe.js';

const h264: VideoInfo = {
  streamIndex: 0, codec: 'h264', profile: 'High', level: 40, pixFmt: 'yuv420p', width: 1920, height: 800, fps: 24, bitDepth: 8, hdr: false,
};
const plan = (video: Partial<VideoInfo>, extra: Partial<Parameters<typeof planVideo>[0]> = {}) =>
  planVideo({ input: 'in.mkv', outDir: 'out', video: { ...h264, ...video }, slot: 'original', encoder: 'nvenc', keyframes: 'gop2', ...extra });
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('decisão de vídeo (§7.2)', () => {
  it('H.264 8-bit 4:2:0 até High é copiado, sem recodificar', () => {
    const p = plan({});
    expect(p.copy).toBe(true);
    expect(after(p.args, '-c:v')).toBe('copy');
    expect(p.args).not.toContain('-vf');
    for (const v of [{ profile: 'Main' }, { profile: 'Constrained Baseline' }, { pixFmt: 'yuvj420p' }])
      expect(isCopyable({ ...h264, ...v })).toBe(true);
  });

  it.each([
    ['HEVC', { codec: 'hevc', profile: 'Main' }],
    ['AV1', { codec: 'av1', profile: 'Main' }],
    ['VP9', { codec: 'vp9', profile: 'Profile 0' }],
    ['H.264 10-bit', { profile: 'High 10', pixFmt: 'yuv420p10le', bitDepth: 10 }],
    ['H.264 4:4:4', { profile: 'High 4:4:4 Predictive', pixFmt: 'yuv444p' }],
  ])('%s → H.264 NVENC na resolução da fonte, pipeline todo na GPU', (_, v) => {
    const p = plan(v);
    expect(p.copy).toBe(false);
    expect(p.gpu).toBe(true);
    expect(after(p.args, '-c:v')).toBe('h264_nvenc');
    expect(after(p.args, '-cq')).toBe('19');
    expect(after(p.args, '-hwaccel')).toBe('cuda');
    expect(after(p.args, '-vf')).toBe('scale_cuda=1920:800:format=yuv420p');
    expect([p.width, p.height]).toEqual([1920, 800]);
  });

  it('perfil NVENC de referência', () => {
    const a = plan({ codec: 'hevc' }).args.join(' ');
    expect(a).toContain('-preset p6 -tune hq -rc vbr -cq 19 -b:v 0 -spatial-aq 1 -temporal-aq 1 -rc-lookahead 32 -bf 3 -b_ref_mode middle -profile:v high');
  });

  it('HDR → tone-mapping zscale+hable na CPU, codificação no hardware', () => {
    const p = plan({ codec: 'hevc', hdr: true, pixFmt: 'yuv420p10le', bitDepth: 10 });
    expect(p.gpu).toBe(false);
    expect(after(p.args, '-vf')).toMatch(/^zscale=t=linear.*tonemap=tonemap=hable.*zscale=t=bt709:m=bt709:r=tv:w=1920:h=800,format=yuv420p$/);
    expect(after(p.args, '-c:v')).toBe('h264_nvenc');
    expect(isCopyable({ ...h264, hdr: true })).toBe(false);
  });

  it('fallback: sem GPU permitida decodifica e escala na CPU', () => {
    const p = plan({ codec: 'hevc' }, { allowGpu: false });
    expect(p.gpu).toBe(false);
    expect(p.args).not.toContain('-hwaccel');
    expect(after(p.args, '-vf')).toBe('scale=1920:800,format=yuv420p');
  });

  it('sem hardware → libx264 slow crf 18', () => {
    const p = plan({ codec: 'hevc' }, { encoder: 'cpu' });
    expect(p.args.join(' ')).toContain('-c:v libx264 -preset slow -crf 18');
    expect(p.gpu).toBe(false);
  });

  it('posição gerada: escala sem distorção, lados pares, -cq da posição, nunca aumenta', () => {
    const p = plan({}, { slot: '720p', keyframes: 'source' });
    expect(p.copy).toBe(false);
    expect([p.width, p.height]).toEqual([1280, 534]);
    expect(after(p.args, '-cq')).toBe('21');
    expect(fitBox(1920, 800, '360p')).toEqual({ width: 640, height: 266 });
    expect(fitBox(1440, 1080, '720p')).toEqual({ width: 960, height: 720 });
    expect(fitBox(1280, 720, '1080p')).toEqual({ width: 1280, height: 720 });
    expect(after(plan({}, { slot: '360p' }).args, '-cq')).toBe('23');
    expect(after(plan({}, { slot: '1080p' }).args, '-cq')).toBe('20');
  });

  it('quadros-chave: seguem a fonte quando a original é cópia; GOP de 2 s quando a original é gerada', () => {
    const src = plan({}, { slot: '720p', keyframes: 'source' }).args;
    expect(after(src, '-force_key_frames')).toBe('source');
    expect(after(src, '-forced-idr')).toBe('1');
    expect(after(plan({ codec: 'hevc' }, { keyframes: 'gop2' }).args, '-force_key_frames')).toBe('expr:gte(t,n_forced*2)');
  });

  it('teto de taxa: gerada nunca passa da fonte proporcional à área; original gerada até 2×', () => {
    const p = plan({}, { slot: '720p', sourceBitrate: 3_280_000 });
    expect(Number(after(p.args, '-maxrate'))).toBe(Math.round(3_280_000 * ((1280 * 534) / (1920 * 800)) ** 0.75));
    expect(Number(after(p.args, '-maxrate'))).toBeLessThan(3_280_000);
    expect(after(p.args, '-bufsize')).toBe(String(Number(after(p.args, '-maxrate')) * 2));
    expect(after(plan({ codec: 'hevc' }, { sourceBitrate: 1_000_000 }).args, '-maxrate')).toBe('2000000');
    expect(plan({}, { sourceBitrate: 1_000_000 }).args).not.toContain('-maxrate'); // cópia não tem teto
  });

  it('HLS fMP4 de 6 s', () => {
    expect(plan({}).args.join(' ')).toContain('-f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4');
  });

  it('argumentos sempre em itens separados (nada de string com espaço passada como comando)', () => {
    const p = plan({}, { input: 'C:/Meus Vídeos/filme.mkv', outDir: 'C:/saída dir' });
    expect(p.args).toContain('C:/Meus Vídeos/filme.mkv');
    for (const a of p.args.filter((x) => !x.includes('Meus') && !x.includes('saída'))) expect(a.startsWith('-') || !a.includes(' ')).toBe(true);
  });
});

describe('decisão de áudio (§7.3)', () => {
  const a = (codec: string, channels: number, profile: string | null = null) =>
    planAudio({ input: 'in', outDir: 'o', streamIndex: 2, codec, profile, channels });
  it('AAC-LC até 6 canais é copiado', () => {
    expect(a('aac', 6, 'LC').copy).toBe(true);
    expect(a('aac', 2, 'LC').args).toEqual(expect.arrayContaining(['-map', '0:2', '-c:a', 'copy']));
  });
  it('surround vira AAC 5.1 384k; estéreo/mono AAC 2.0 192k; HE-AAC e 7.1 recodificam', () => {
    expect(a('eac3', 6).args.join(' ')).toContain('-c:a aac -b:a 384k -ac 6');
    expect(a('truehd', 8).args.join(' ')).toContain('-b:a 384k -ac 6');
    expect(a('ac3', 2).args.join(' ')).toContain('-c:a aac -b:a 192k -ac 2');
    expect(a('mp3', 1).args.join(' ')).toContain('-ac 2');
    expect(a('aac', 2, 'HE-AAC').copy).toBe(false);
    expect(a('aac', 8, 'LC').copy).toBe(false);
  });
});

describe('probe', () => {
  const raw = {
    format: { duration: '125.5' },
    streams: [
      { index: 0, codec_type: 'video', codec_name: 'mjpeg', width: 300, height: 300, disposition: { attached_pic: 1 } },
      { index: 1, codec_type: 'video', codec_name: 'hevc', profile: 'Main 10', pix_fmt: 'yuv420p10le', width: 3840, height: 2160,
        color_transfer: 'smpte2084', avg_frame_rate: '24000/1001' },
      { index: 2, codec_type: 'audio', codec_name: 'eac3', channels: 6, tags: { language: 'pt-BR', title: 'PT\u0000BR\n5.1' } },
      { index: 3, codec_type: 'audio', codec_name: 'aac', profile: 'LC', channels: 2, disposition: { default: 1 }, tags: { language: 'en' } },
      { index: 4, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'por' } },
      { index: 5, codec_type: 'subtitle', codec_name: 'ass', disposition: { forced: 1 }, tags: { language: 'eng', title: 'Cantadas' } },
    ],
  };
  const p = parseProbe(raw);
  it('campos técnicos, HDR e capa ignorada', () => {
    expect(p.duration).toBe(125.5);
    expect(p.video).toMatchObject({ streamIndex: 1, codec: 'hevc', width: 3840, height: 2160, bitDepth: 10, hdr: true });
    // a capa embutida (stream 0) nunca é mapeada como vídeo
    expect(after(planVideo({ input: 'i', outDir: 'o', video: p.video!, slot: '720p', encoder: 'cpu', keyframes: 'gop2' }).args, '-map')).toBe('0:1');
    expect(p.video!.fps).toBeCloseTo(23.976, 2);
    expect(parseProbe({ streams: [{ index: 0, codec_type: 'video', codec_name: 'hevc', width: 2, height: 2, color_transfer: 'arib-std-b67' }] }).video!.hdr).toBe(true);
    expect(parseProbe({ streams: [{ index: 0, codec_type: 'video', codec_name: 'hevc', width: 2, height: 2, color_transfer: 'bt709' }] }).video!.hdr).toBe(false);
  });
  it('áudio original = padrão do arquivo; sem padrão, a primeira', () => {
    expect(p.audio.map((a) => a.isOriginal)).toEqual([false, true]);
    expect(p.audio[0]).toMatchObject({ language: 'pt-BR', label: 'PT BR 5.1' });
    const noDefault = parseProbe({ streams: raw.streams.map((s) => ({ ...s, disposition: {} })) });
    expect(noDefault.audio.map((a) => a.isOriginal)).toEqual([true, false]);
  });
  it('legenda de imagem não suportada; ASS registra perda de estilo; forçada vem do arquivo', () => {
    expect(p.subtitles[0]).toMatchObject({ format: 'hdmv_pgs_subtitle', supported: false });
    expect(p.subtitles[1]).toMatchObject({ supported: true, forced: true, label: 'Cantadas (sem estilo)', language: 'eng' });
  });
});

describe('codificador', () => {
  it('ordem por plataforma e teste real decide; HW_ENCODER força', async () => {
    expect(candidates('win32')).toEqual(['nvenc', 'qsv', 'amf']);
    expect(candidates('darwin')).toEqual(['videotoolbox']);
    expect(candidates('linux')).toEqual(['nvenc', 'qsv', 'vaapi']);
    const tried: Encoder[] = [];
    const test = async (e: Encoder) => (tried.push(e), e === 'amf');
    expect(await detectEncoder('auto', test, 'win32')).toBe('amf');
    expect(tried).toEqual(['nvenc', 'qsv', 'amf']);
    expect(await detectEncoder('auto', async () => false, 'linux')).toBe('cpu');
    expect(await detectEncoder('qsv', async () => false, 'win32')).toBe('qsv');
  });
});

describe('progresso, miniaturas, prévia e master', () => {
  it('progresso por -progress pipe:1 com fps e ETA', () => {
    expect(parseProgress({ out_time_us: '30000000', fps: '120.5', speed: '5x', progress: 'continue' }, 120))
      .toEqual({ progress: 0.25, fps: 120.5, etaSeconds: 18 });
    expect(parseProgress({ out_time_us: 'N/A', fps: '0', speed: 'N/A', progress: 'end' }, 120)).toMatchObject({ progress: 1, etaSeconds: 0 });
  });

  it('thumbs.vtt aponta coordenadas nas folhas 10×10', () => {
    const vtt = thumbsVtt(1005, h264).split('\n');
    expect(vtt[0]).toBe('WEBVTT');
    expect(vtt).toContain('00:00:00.000 --> 00:00:10.000');
    expect(vtt).toContain('sprite-001.jpg#xywh=0,0,240,100');
    expect(vtt).toContain('sprite-001.jpg#xywh=240,0,240,100'); // 2º quadro
    expect(vtt).toContain('sprite-002.jpg#xywh=0,0,240,100'); // 101º quadro abre outra folha
    expect(vtt.at(-3)).toBe('00:16:40.000 --> 00:16:45.000');
  });

  it('prévia: 8 trechos de 1,5 s entre 10% e 85%, 480p, sem áudio', () => {
    const a = planPreview('in', 'p.mp4', h264, 1000, 'nvenc');
    const ss = a.flatMap((x, i) => (x === '-ss' ? [Number(a[i + 1])] : []));
    expect(ss).toHaveLength(8);
    expect(ss[0]).toBe(100);
    expect(ss[7]).toBe(850);
    expect(a.filter((x) => x === '1.5')).toHaveLength(8);
    expect(a.join(' ')).toContain('scale=854:356');
    expect(a).toContain('-an');
    expect(a.join(' ')).toContain('concat=n=8:v=1:a=0');
  });

  it('master: versões prontas da maior para a menor, grupos de áudio/legenda, rótulo sem aspas nem quebra', () => {
    const m = buildMaster(
      [
        { width: 640, height: 266, codec: 'avc1.64001E', bitrate: 800_000, peak_bitrate: 1_000_000, hls_dir: '1/2/video/360p' },
        { width: 1920, height: 800, codec: avc1('High', 40), bitrate: 6_000_000, peak_bitrate: 9_000_000, hls_dir: '1/2/video/original' },
      ],
      [
        { language: 'por', label: 'PT "x"\n#EXT-X-ENDLIST', is_default: 0, is_original: 1, rendition_dir: '1/2/audio/7' },
        { language: 'eng', label: null, is_default: 0, is_original: 0, rendition_dir: '1/2/audio/8' },
      ],
      [{ language: 'por', label: 'Forçada', forced: 1, is_default: 0, vtt_path: '1/2/subs/9.vtt' }],
      (rel) => `/s/K/${rel}`,
    );
    const lines = m.trim().split('\n');
    expect(lines[0]).toBe('#EXTM3U');
    expect(lines.filter((l) => l.startsWith('#EXT-X-ENDLIST'))).toHaveLength(0);
    expect(m).toContain('NAME="PT x#EXT-X-ENDLIST",LANGUAGE="por",DEFAULT=YES');
    expect(m).toContain('NAME="eng",LANGUAGE="eng",DEFAULT=NO');
    expect(m).toContain('URI="/s/K/1/2/audio/7/index.m3u8"');
    expect(m).toContain('TYPE=SUBTITLES,GROUP-ID="subs",NAME="Forçada",LANGUAGE="por",DEFAULT=YES,AUTOSELECT=YES,FORCED=YES,URI="/s/K/1/2/subs/9.m3u8"');
    const inf = lines.filter((l) => l.startsWith('#EXT-X-STREAM-INF'));
    expect(inf[0]).toContain('RESOLUTION=1920x800');
    expect(inf[0]).toContain('BANDWIDTH=9400000');
    expect(inf[0]).toContain('CODECS="avc1.640028,mp4a.40.2"');
    expect(inf[0]).toContain('AUDIO="aud",SUBTITLES="subs"');
    expect(lines[lines.indexOf(inf[0]!) + 1]).toBe('/s/K/1/2/video/original/index.m3u8');
    expect(buildMaster([{ width: 2, height: 2, codec: null, bitrate: null, peak_bitrate: null, hls_dir: 'a' }], [], [], (rel) => `/s/K/${rel}`))
      .not.toContain('AUDIO=');
  });
});

describe('master: legenda de reserva em português', () => {
  const sub = (language: string, forced: number, is_default: number, n = language + forced) =>
    ({ language, label: n, forced, is_default, vtt_path: `1/2/subs/${n}.vtt` });
  const aud = (language: string) => [{ language, label: null, is_default: 1, is_original: 0, rendition_dir: '1/2/audio/7' }];
  const vid = [{ width: 2, height: 2, codec: null, bitrate: null, peak_bitrate: null, hls_dir: 'a' }];
  /** Nomes (label) das legendas com DEFAULT=YES. */
  const defaults = (audio: string, subs: ReturnType<typeof sub>[]) =>
    buildMaster(vid, aud(audio), subs, (rel) => `/s/K/${rel}`).split('\n')
      .filter((l) => l.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES') && l.includes('DEFAULT=YES'))
      .map((l) => /NAME="([^"]*)"/.exec(l)![1]!.replace(/, forçada$/, ''));

  it('nenhuma Padrão, áudio eng: DEFAULT=YES na pt-BR completa, mesmo com a forçada pt antes na lista', () => {
    const m = buildMaster(vid, aud('eng'), [sub('pt', 1, 0, 'F'), sub('pt-BR', 0, 0, 'C')], (rel) => `/s/K/${rel}`);
    expect(m).toContain('NAME="C",LANGUAGE="pt-BR",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO');
    expect(m).toContain('NAME="F, forçada",LANGUAGE="pt",DEFAULT=NO,AUTOSELECT=NO,FORCED=YES');
  });
  it('nenhuma Padrão, áudio eng, só forçada pt: DEFAULT=YES na forçada', () => {
    expect(defaults('eng', [sub('eng', 0, 0, 'E'), sub('pt', 1, 0, 'F')])).toEqual(['F']);
  });
  it('nenhuma Padrão, áudio por: só a forçada pt ganha DEFAULT=YES; a completa fica NO', () => {
    expect(defaults('por', [sub('pt-BR', 0, 0, 'C'), sub('pt', 1, 0, 'F')])).toEqual(['F']);
    expect(defaults('por', [sub('pt-BR', 0, 0, 'C')])).toEqual([]);
  });
  it('nenhuma Padrão, áudio und: igual ao áudio por', () => {
    expect(defaults('und', [sub('pt-BR', 0, 0, 'C'), sub('pt', 1, 0, 'F')])).toEqual(['F']);
    expect(defaults('und', [sub('pt-BR', 0, 0, 'C')])).toEqual([]);
  });
  it('com Padrão marcado: só ela tem DEFAULT=YES (a regra não entra)', () => {
    expect(defaults('eng', [sub('pt-BR', 0, 0, 'C'), sub('eng', 0, 1, 'E'), sub('pt', 1, 0, 'F')])).toEqual(['E']);
  });
  it('pt-BR vence por, que vence pt-PT; empate fica com a primeira', () => {
    expect(defaults('eng', [sub('pt-PT', 0, 0, 'P'), sub('por', 0, 0, 'O'), sub('pt-BR', 0, 0, 'B')])).toEqual(['B']);
    expect(defaults('eng', [sub('pt-PT', 0, 0, 'P'), sub('por', 0, 0, 'O')])).toEqual(['O']);
    expect(defaults('eng', [sub('pt-PT', 0, 0, 'P')])).toEqual(['P']);
    expect(defaults('eng', [sub('pt', 0, 0, 'A'), sub('POR', 0, 0, 'B')])).toEqual(['A']);
  });
});
