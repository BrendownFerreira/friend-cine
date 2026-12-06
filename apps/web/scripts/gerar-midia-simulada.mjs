// Gera a mídia e as imagens SIMULADAS do modo de desenvolvimento sem API (npm run dev:mock).
// Saída em apps/web/mock-media/ (fora do git). Exige ffmpeg no PATH. Rodar: npm -w @friend-cine/web run mock:media
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mock-media');
const DUR = 120; // segundos do vídeo de teste
const ffIn = (cwd, ...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit', cwd });
const ff = (...args) => ffIn(undefined, ...args);
// HLS fMP4: o ffmpeg grava o init.mp4 relativo ao próprio cwd, por isso ffIn(out, ...).
const dir = (p) => (mkdirSync(p, { recursive: true }), p);

const demo = dir(join(root, 'media', 'demo'));

// Vídeo: três posições com quadros-chave a cada 2 s (alinhados), HLS fMP4 de 6 s.
const levels = [
  { name: '1080p', w: 1920, h: 1080, br: '5000k' },
  { name: '720p', w: 1280, h: 720, br: '2500k' },
  { name: '360p', w: 640, h: 360, br: '700k' },
];
for (const l of levels) {
  const out = dir(join(demo, 'video', l.name));
  ffIn(out,
    '-f', 'lavfi', '-i', `testsrc2=size=${l.w}x${l.h}:rate=24:duration=${DUR}`,
    '-vf', `drawtext=text='${l.name} %{pts\\:hms}':fontcolor=white:fontsize=${Math.round(l.h / 12)}:x=40:y=40:box=1:boxcolor=black@0.5`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', l.br, '-maxrate', l.br, '-bufsize', l.br,
    '-g', '48', '-keyint_min', '48', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-an',
    '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', join(out, 'seg-%03d.m4s'), join(out, 'index.m3u8'),
  );
}

// Áudio: duas faixas (tons diferentes) como rendições separadas.
const audios = [
  { id: 'pt', freq: 440, name: 'Português', lang: 'pt-BR', def: 'YES' },
  { id: 'en', freq: 660, name: 'English', lang: 'en', def: 'NO' },
];
for (const a of audios) {
  const out = dir(join(demo, 'audio', a.id));
  ffIn(out,
    '-f', 'lavfi', '-i', `sine=frequency=${a.freq}:duration=${DUR}`, '-af', 'volume=0.15',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
    '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', join(out, 'seg-%03d.m4s'), join(out, 'index.m3u8'),
  );
}

// Legendas WebVTT, uma frase a cada 6 s.
const ts = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000`;
const subs = { pt: 'Legenda simulada em português', en: 'Simulated English subtitle' };
for (const [id, text] of Object.entries(subs)) {
  let vtt = 'WEBVTT\n\n';
  for (let s = 0; s < DUR; s += 6) vtt += `${ts(s)} --> ${ts(s + 4)}\n${text} — ${s} s\n\n`;
  writeFileSync(join(dir(join(demo, 'subs')), `${id}.vtt`), vtt);
}

// Master estático (na API ele é montado na hora a partir do banco).
const master = [
  '#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS',
  ...audios.map((a) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${a.name}",LANGUAGE="${a.lang}",DEFAULT=${a.def},AUTOSELECT=YES,URI="audio/${a.id}/index.m3u8"`),
  `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="Português",LANGUAGE="pt-BR",DEFAULT=YES,AUTOSELECT=YES,URI="subs/pt.m3u8"`,
  `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=NO,URI="subs/en.m3u8"`,
  ...levels.map((l) => `#EXT-X-STREAM-INF:BANDWIDTH=${parseInt(l.br) * 1000 + 128000},RESOLUTION=${l.w}x${l.h},CODECS="avc1.640028,mp4a.40.2",AUDIO="aud",SUBTITLES="sub"\nvideo/${l.name}/index.m3u8`),
].join('\n');
writeFileSync(join(demo, 'master.m3u8'), master + '\n');
for (const id of Object.keys(subs)) {
  writeFileSync(join(demo, 'subs', `${id}.m3u8`), `#EXTM3U\n#EXT-X-TARGETDURATION:${DUR}\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:${DUR},\n${id}.vtt\n#EXT-X-ENDLIST\n`);
}

// Sprite da barra: um quadro a cada 10 s, 240 px, folha 10x10, e o thumbs.vtt com as coordenadas.
const thumbs = dir(join(demo, 'thumbs'));
const TW = 240, TH = 135, EVERY = 10;
ff('-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=24:duration=${DUR}`, '-vf', `fps=1/${EVERY},scale=${TW}:${TH},tile=10x10`, '-frames:v', '1', join(thumbs, 'sprite-0.jpg'));
let tvtt = 'WEBVTT\n\n';
for (let i = 0; i * EVERY < DUR; i++) {
  tvtt += `${ts(i * EVERY)} --> ${ts(Math.min((i + 1) * EVERY, DUR))}\nsprite-0.jpg#xywh=${(i % 10) * TW},${Math.floor(i / 10) * TH},${TW},${TH}\n\n`;
}
writeFileSync(join(thumbs, 'thumbs.vtt'), tvtt);

// Prévia animada: 8 trechos de 1,5 s, 480p, sem áudio.
const parts = Array.from({ length: 8 }, (_, i) => Math.round(DUR * (0.1 + (0.75 * i) / 7)));
const sel = parts.map((t) => `between(t,${t},${t + 1.5})`).join('+');
ff('-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=24:duration=${DUR}`, '-vf', `select='${sel}',setpts=N/24/TB,scale=-2:480`, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(demo, 'preview.mp4'));

// Pôsteres e fundos sintéticos (claramente artificiais), um por título simulado.
const art = [
  ['#7a2e1f', '#1a0d08'], ['#1f4f7a', '#08131f'], ['#6b6420', '#16140a'], ['#4d2470', '#120a1c'],
  ['#1f6e5a', '#081a15'], ['#7a1f33', '#1c070c'], ['#3b4466', '#0c0f18'], ['#8a6a1f', '#1f1708'],
  ['#2a6b7a', '#08171a'], ['#6e3b1f', '#190d07'], ['#5a1f7a', '#14071c'], ['#1f7a3b', '#071c0e'],
];
const images = dir(join(root, 'images'));
art.forEach(([a, b], i) => {
  const n = String(i + 1).padStart(2, '0');
  ff('-f', 'lavfi', '-i', `gradients=size=500x750:c0=${a}:c1=${b}:x0=0:y0=0:x1=500:y1=750:nb_colors=2,format=yuv420p`,
    '-vf', `noise=alls=12:allf=t,drawtext=text='SIMULADO ${n}':fontcolor=white@0.55:fontsize=34:x=(w-tw)/2:y=h-90`, '-frames:v', '1', join(images, `poster-${n}.jpg`));
  ff('-f', 'lavfi', '-i', `gradients=size=1920x1080:c0=${b}:c1=${a}:x0=0:y0=1080:x1=1920:y1=0:nb_colors=2,format=yuv420p`,
    '-vf', 'noise=alls=10:allf=t', '-frames:v', '1', join(images, `backdrop-${n}.jpg`));
  ff('-f', 'lavfi', '-i', `gradients=size=640x360:c0=${a}:c1=${b}:nb_colors=2,format=yuv420p`,
    '-vf', `drawtext=text='EP ${n}':fontcolor=white@0.5:fontsize=40:x=30:y=h-70`, '-frames:v', '1', join(images, `still-${n}.jpg`));
});

// eslint-disable-next-line no-undef
console.log(`Mídia simulada em ${root}`);
