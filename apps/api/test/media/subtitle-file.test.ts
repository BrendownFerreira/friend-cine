import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runFfmpeg } from '../../src/media/ffmpeg.js';
import { assToWebVtt, decodeSubtitleBytes, toWebVtt } from '../../src/media/subtitle-file.js';

const ASS = [
  '[Script Info]', 'ScriptType: v4.00+', '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1', '',
  '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Olá mundo',
  'Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,{\\b1}Negrito{\\b0} aqui',
  'Comment: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,Isto é comentário', '',
].join('\n');
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

describe('decodeSubtitleBytes', () => {
  it('UTF-8 com BOM sai sem o BOM', () => {
    expect(decodeSubtitleBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Olá, ação', 'utf8')]))).toBe('Olá, ação');
  });
  it('sem ser UTF-8 válido, lê como windows-1252', () => {
    expect(decodeSubtitleBytes(Buffer.from([0x63, 0x6f, 0x72, 0x61, 0xe7, 0xe3, 0x6f]))).toBe('coração');
  });
});

describe('assToWebVtt', () => {
  it('com run falso: entrada e saída num diretório temporário, argumentos em vetor, e o temporário some', async () => {
    let seen: string[] = [];
    const vtt = await assToWebVtt(ASS, async (args) => {
      seen = args;
      expect(readFileSync(args[args.indexOf('-i') + 1]!, 'utf8')).toBe(ASS);
      writeFileSync(args.at(-1)!, 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nOlá mundo\n');
      return '';
    });
    expect(vtt).toContain('Olá mundo');
    expect(seen.slice(0, 5)).toEqual(['-protocol_whitelist', 'file', '-f', 'ass', '-i']);
    expect(seen.slice(6)).toEqual(['-f', 'webvtt', seen[8]]);
    expect(existsSync(path.dirname(seen[5]!))).toBe(false);
  });
  it('falha do FFmpeg: propaga o erro e apaga o temporário mesmo assim', async () => {
    let dir = '';
    await expect(assToWebVtt(ASS, async (args) => {
      dir = path.dirname(args[5]!);
      throw new Error('ffmpeg quebrou');
    })).rejects.toThrow('ffmpeg quebrou');
    expect(existsSync(dir)).toBe(false);
  });
  it.skipIf(!hasFfmpeg)('com FFmpeg de verdade: duas falas, sem a marcação {\\b1} e sem o Comment', async () => {
    const vtt = await assToWebVtt(ASS);
    const { vtt: clean } = toWebVtt(vtt, 'vtt');
    expect(clean).toContain('Olá mundo');
    expect(clean).toContain('Negrito');
    expect(clean).not.toMatch(/\\b1|\{|comentário/);
    expect(clean.match(/-->/g)).toHaveLength(2);
  });
  it.skipIf(!hasFfmpeg)('com FFmpeg de verdade: conteúdo ffconcat não lê arquivo vizinho (demuxer fixo em ass)', async () => {
    // um arquivo vizinho do .ass, criado no diretório temporário que o assToWebVtt gera, logo antes de o FFmpeg rodar
    const withNeighbor: typeof runFfmpeg = async (args, opts) => {
      const dir = path.dirname(args[args.indexOf('-i') + 1]!);
      writeFileSync(path.join(dir, 'local.srt'), '1\n00:00:01,000 --> 00:00:02,000\nSEGREDO\n');
      return runFfmpeg(args, opts);
    };
    const out = await assToWebVtt("ffconcat version 1.0\nfile 'local.srt'\n", withNeighbor).catch((e: unknown) => String(e));
    expect(out).not.toContain('SEGREDO');
    if (out.startsWith('WEBVTT')) expect(() => toWebVtt(out, 'vtt')).toThrow(/falas de legenda/);
  });
});

describe('toWebVtt', () => {
  it('SRT com BOM, CRLF e numeração vira VTT', () => {
    const r = toWebVtt('\uFEFF1\r\n00:00:01,000 --> 00:00:03,500\r\nOlá\r\n\r\n2\r\n00:01:02,250 --> 00:01:04,000\r\nNão <i>mesmo</i>\r\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nOlá\n\n00:01:02.250 --> 00:01:04.000\nNão <i>mesmo</i>\n');
    expect(r.end).toBe(64);
  });
  it('SRT sem numeração e com bloco quebrado: ignora o bloco sem tempo', () => {
    const r = toWebVtt('00:00:01,000 --> 00:00:02,000\nA\n\nlixo\n\n00:00:03,000 --> 00:00:04,000\nB\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA\n\n00:00:03.000 --> 00:00:04.000\nB\n');
  });
  it('VTT válido é regravado limpo; sem cabeçalho é recusado', () => {
    expect(toWebVtt('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nOi\n', 'vtt').vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000 align:start\nOi\n');
    expect(() => toWebVtt('00:01.000 --> 00:02.000\nOi\n', 'vtt')).toThrow(/falas de legenda/);
  });
  it('texto sem fala é recusado', () => expect(() => toWebVtt('oi\n\ntchau', 'srt')).toThrow(/falas de legenda/));
  it('texto vazio é recusado', () => expect(() => toWebVtt('', 'srt')).toThrow(/falas de legenda/));
  it('fala sem texto é descartada', () => {
    const r = toWebVtt('1\n00:00:01,000 --> 00:00:02,000\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nB\n');
    expect(r.end).toBe(4);
  });
  it('tempo final menor que o inicial é descartado; se só havia ela, recusa', () => {
    const r = toWebVtt('00:00:05,000 --> 00:00:02,000\nX\n\n00:00:01,000 --> 00:00:02,500\nA\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nA\n');
    expect(r.end).toBe(2.5);
    expect(() => toWebVtt('00:00:05,000 --> 00:00:02,000\nX\n', 'srt')).toThrow(/falas de legenda/);
  });
  it('VTT descarta NOTE/STYLE, identificador e mantém horas; end é o maior fim', () => {
    const r = toWebVtt('WEBVTT\n\nNOTE x\n\nSTYLE\n::cue{color:red}\n\nid1\n01:00:00.000 --> 01:00:02.000\nL1\nL2\n\n00:01.000 --> 00:02.000\nOi\n', 'vtt');
    expect(r.vtt).toBe('WEBVTT\n\n01:00:00.000 --> 01:00:02.000\nL1\nL2\n\n00:00:01.000 --> 00:00:02.000\nOi\n');
    expect(r.end).toBe(3602);
  });
  it('--> no texto e nas configurações é escapado', () => {
    const r = toWebVtt('00:00:01,000 --> 00:00:02,000 align:start-->x\nA --> B\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000 align:start--&gt;x\nA --&gt; B\n');
  });
  it('SRT sem linha em branco entre falas: as duas aparecem e o número some', () => {
    const r = toWebVtt('1\n00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\nB\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA\n\n00:00:03.000 --> 00:00:04.000\nB\n');
  });
  it('entrada patológica não trava (sem ReDoS)', () => {
    const t0 = performance.now();
    expect(() => toWebVtt(`00:00:01,000 --> 00:00:02,000${' '.repeat(100000)}\u2028`, 'srt')).toThrow(/falas de legenda/);
    expect(performance.now() - t0).toBeLessThan(200);
  });
  it('hora com 400 dígitos é descartada, sem Infinity nem NaN', () => {
    const r = toWebVtt(`00:00:01,000 --> ${'9'.repeat(400)}:00:02,000\nX\n\n00:00:03,000 --> 00:00:04,000\nB\n`, 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nB\n');
    expect(r.end).toBe(4);
    expect(`${r.vtt}${r.end}`).not.toMatch(/Infinity|NaN/);
  });
  it('linha só com espaços separa blocos e não perde texto', () => {
    const r = toWebVtt('00:00:01,000 --> 00:00:02,000\nA\n \n \nB\n\n00:00:03,000 --> 00:00:04,000\nC\n', 'srt');
    expect(r.vtt).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA\n\n00:00:03.000 --> 00:00:04.000\nC\n');
  });
});
