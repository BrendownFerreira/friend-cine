import { describe, expect, it } from 'vitest';
import { toWebVtt } from '../../src/media/subtitle-file.js';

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
