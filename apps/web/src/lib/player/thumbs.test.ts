import { describe, expect, it } from 'vitest';
import { cueAt, parseThumbsVtt } from './thumbs';

const vtt = `WEBVTT

00:00:00.000 --> 00:00:10.000
sprite-0.jpg#xywh=0,0,240,135

00:00:10.000 --> 00:00:20.000
sprite-0.jpg#xywh=240,0,240,135

00:00:20.000 --> 00:00:30.000
sprite-0.jpg#xywh=480,0,240,135
`;

describe('thumbs', () => {
  const cues = parseThumbsVtt(vtt, '/media/demo/thumbs/thumbs.vtt');
  it('lê os cues com retângulo e URL resolvida', () => {
    expect(cues).toHaveLength(3);
    expect(cues[2]).toEqual({ start: 20, end: 30, url: '/media/demo/thumbs/sprite-0.jpg', x: 480, y: 0, w: 240, h: 135 });
  });
  it('cueAt acha o cue do instante', () => {
    expect(cueAt(cues, 25)).toBe(cues[2]);
    expect(cueAt(cues, 10)).toBe(cues[1]);
  });
  it('mantém a origem quando o vtt é absoluto', () => {
    expect(parseThumbsVtt(vtt, 'https://x.test/m/t.vtt')[0]!.url).toBe('https://x.test/m/sprite-0.jpg');
  });
  it('mantém a query do sprite quando o vtt é relativo', () => {
    const c = parseThumbsVtt('00:00:00.000 --> 00:00:10.000\nsprite-0.jpg?sig=abc#xywh=0,0,240,135\n', '/m/t.vtt');
    expect(c[0]!.url).toBe('/m/sprite-0.jpg?sig=abc');
  });
  it('sprite relativo ao vtt assinado herda o token; com origem própria, sai absoluto', () => {
    expect(parseThumbsVtt(vtt, '/s/tok.sig/12/1/thumbs/thumbs.vtt')[0]!.url).toBe('/s/tok.sig/12/1/thumbs/sprite-0.jpg');
    expect(parseThumbsVtt(vtt, 'https://midia.exemplo.test/s/tok.sig/12/1/thumbs/thumbs.vtt')[0]!.url).toBe('https://midia.exemplo.test/s/tok.sig/12/1/thumbs/sprite-0.jpg');
  });
});
