import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildMaster, type MasterSubtitle } from '../../src/media/hls.js';
import { parseProbe } from '../../src/media/probe.js';
import { isForcedName } from '../../src/media/subtitle-file.js';
import { readTorrentSubtitle } from '../../src/torrent/subtitle-input.js';

const sub = (language: string, forced: number, label: string | null, is_default = 0, n = `${language}${forced}`): MasterSubtitle =>
  ({ language, label, forced, is_default, vtt_path: `1/2/subs/${n}.vtt` });
const vid = [{ width: 2, height: 2, codec: null, bitrate: null, peak_bitrate: null, hls_dir: 'a' }];
const aud = (language: string) => [{ language, label: null, is_default: 1, is_original: 0, rendition_dir: '1/2/audio/7' }];
const subLines = (audio: string, subs: MasterSubtitle[]) =>
  buildMaster(vid, aud(audio), subs, (rel) => `/s/K/${rel}`).split('\n').filter((l) => l.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES'));
const names = (audio: string, subs: MasterSubtitle[]) => subLines(audio, subs).map((l) => /NAME="([^"]*)"/.exec(l)![1]);

describe('NAME da legenda forçada no master', () => {
  it('com rótulo: ", forçada" no fim; a completa fica como está', () => {
    expect(names('eng', [sub('pt-BR', 0, 'Português (Brasil)'), sub('pt-BR', 1, 'Português (Brasil)')]))
      .toEqual(['Português (Brasil)', 'Português (Brasil), forçada']);
  });
  it('sem rótulo: o código do idioma e ", forçada" (o player troca o código pelo nome do idioma)', () => {
    expect(names('eng', [sub('pt-BR', 0, null), sub('pt-BR', 1, null)])).toEqual(['pt-BR', 'pt-BR, forçada']);
  });
  it('não duplica quando o rótulo já diz forçada ou forced', () => {
    expect(names('eng', [sub('pt-BR', 1, 'FORÇADA PT-BR'), sub('pt-BR', 1, 'Brazilian (Forced)'), sub('pt', 1, 'Forcada')]))
      .toEqual(['FORÇADA PT-BR', 'Brazilian (Forced)', 'Forcada']);
  });
  it('mantém o atributo FORCED', () => {
    expect(subLines('eng', [sub('pt-BR', 1, null)])[0]).toContain('FORCED=YES');
  });
});

describe('legenda padrão: a forçada nunca vale como a completa', () => {
  const dflt = (audio: string, subs: MasterSubtitle[]) =>
    subLines(audio, subs).filter((l) => l.includes('DEFAULT=YES')).map((l) => /URI="[^"]*\/([^/]*)\.m3u8"/.exec(l)![1]);
  it('áudio eng, forçada pt antes da completa pt-BR: a completa', () => {
    expect(dflt('eng', [sub('pt', 1, 'F', 0, 'F'), sub('pt-BR', 0, 'C', 0, 'C')])).toEqual(['C']);
  });
  it('áudio pt, com completa e forçada: só a forçada liga sozinha', () => {
    expect(dflt('por', [sub('pt-BR', 0, 'C', 0, 'C'), sub('pt-BR', 1, 'F', 0, 'F')])).toEqual(['F']);
  });
  it('áudio eng, só completas e uma forçada eng: a completa pt', () => {
    expect(dflt('eng', [sub('eng', 1, 'E', 0, 'E'), sub('pt', 0, 'C', 0, 'C')])).toEqual(['C']);
  });
});

describe('marca de forçada na entrada', () => {
  it('isForcedName: palavra separada por ponto, hífen, sublinhado ou espaço', () => {
    for (const n of ['Filme.pt-BR.forced.srt', 'Filme-forçada.srt', 'Filme_forcada_pt.srt', 'Filme FORCED.vtt', 'Filme (Forced).srt', 'Filme.Forçada.srt'])
      expect(isForcedName(n), n).toBe(true);
    for (const n of ['Filme.pt-BR.srt', 'Reinforced.2020.srt', 'Filme.enforced.srt', 'forcedlabor.srt'])
      expect(isForcedName(n), n).toBe(false);
  });
  it('readTorrentSubtitle: Filme.pt-BR.forced.srt vira pt-BR forçada', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fc-forced-'));
    try {
      writeFileSync(path.join(dir, 'Filme.pt-BR.forced.srt'), '1\n00:00:01,000 --> 00:00:02,000\nOi\n');
      writeFileSync(path.join(dir, 'Filme.pt-BR.srt'), '1\n00:00:01,000 --> 00:00:02,000\nOi\n');
      const f = await readTorrentSubtitle(dir, 'Filme.pt-BR.forced.srt');
      expect(f).toMatchObject({ language: 'pt-BR', forced: true });
      expect(await readTorrentSubtitle(dir, 'Filme.pt-BR.srt')).toMatchObject({ language: 'pt-BR', forced: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('probe: disposition forced, ou "(Forced)" no título, marca a faixa', () => {
    const s = (extra: object) => ({ index: 1, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'por' }, ...extra });
    const p = parseProbe({ streams: [
      s({ disposition: { forced: 1 } }), s({ tags: { language: 'por', title: 'Brazilian (Forced)' } }), s({ tags: { language: 'por', title: 'Brazilian' } }),
    ] });
    expect(p.subtitles.map((x) => x.forced)).toEqual([true, true, false]);
  });
});
