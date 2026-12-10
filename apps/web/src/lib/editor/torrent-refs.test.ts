import type { TitleTorrentRefs, TorrentLookup, TorrentRefLink } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { assign, fileName, filesText, linksOf, pairBySize, shortCode, sortLinks, sourceLabel, videoFiles, withoutLink } from './torrent-refs';

const file = (index: number, size: number, kind: TorrentLookup['files'][number]['kind'] = 'video') => ({ index, path: `Pacote/f${index}.mkv`, size, kind });
const src = (sourceId: number, size: number) => ({ sourceId, label: `T1:E${sourceId}`, size });

describe('pairBySize', () => {
  it('tamanho único dos dois lados pareia', () => {
    expect(pairBySize([file(0, 100), file(1, 200)], [src(10, 200), src(11, 100)])).toEqual({ 10: 1, 11: 0 });
  });
  it('tamanho repetido não pareia sozinho, de nenhum dos dois lados', () => {
    // dois arquivos de 100 para uma origem de 100, e duas origens de 300 para um arquivo de 300
    expect(pairBySize([file(0, 100), file(1, 100), file(2, 300)], [src(10, 100), src(11, 300), src(12, 300)])).toEqual({});
    // a repetição de um tamanho não impede o par de outro
    expect(pairBySize([file(0, 100), file(1, 100), file(2, 300)], [src(10, 100), src(11, 300)])).toEqual({ 11: 2 });
  });
  it('tamanho diferente não pareia', () => {
    expect(pairBySize([file(0, 100)], [src(10, 101)])).toEqual({});
  });
  it('cada arquivo e cada origem entram em no máximo um par', () => {
    const a = pairBySize([file(0, 5), file(1, 6), file(2, 7)], [src(1, 5), src(2, 6), src(3, 6), src(4, 8)]);
    expect(Object.keys(a)).toEqual(['1']);
    const files = Object.values(a);
    expect(new Set(files).size).toBe(files.length);
  });
  it('uma origem só', () => {
    expect(pairBySize([file(3, 900), file(4, 20)], [src(7, 900)])).toEqual({ 7: 3 });
  });
  it('arquivo que não é vídeo fica de fora (videoFiles antes do pareamento)', () => {
    const lookup: TorrentLookup = { infoHash: 'a'.repeat(40), name: 'x', files: [file(0, 100, 'subtitle'), file(1, 100), file(2, 55, 'other')] };
    const videos = videoFiles(lookup);
    expect(videos.map((f) => f.index)).toEqual([1]);
    expect(pairBySize(videos, [src(9, 100)])).toEqual({ 9: 1 });
    // se o .srt entrasse, o tamanho repetido impediria o par
    expect(pairBySize(lookup.files, [src(9, 100)])).toEqual({});
  });
});

describe('assign e linksOf', () => {
  it('escolher um arquivo que já era de outra origem passa o arquivo e deixa a outra sem ligar', () => {
    expect(assign({ 1: 5, 2: 6 }, 2, 5)).toEqual({ 2: 5 });
  });
  it('trocar o arquivo de uma origem libera o anterior', () => {
    expect(assign({ 1: 5 }, 1, 6)).toEqual({ 1: 6 });
  });
  it('null desmarca só aquela origem', () => {
    expect(assign({ 1: 5, 2: 6 }, 1, null)).toEqual({ 2: 6 });
  });
  it('o pedido sai na ordem das origens e só com as ligadas', () => {
    expect(linksOf([src(3, 1), src(1, 1), src(2, 1)], { 1: 7, 3: 9 })).toEqual([{ sourceId: 3, fileIndex: 9 }, { sourceId: 1, fileIndex: 7 }]);
  });
});

describe('texto', () => {
  const place = { season: null, episode: null, role: 'original' as const, slot: null };
  it('rótulo: filme, episódio e origem própria com a posição', () => {
    expect(sourceLabel(place)).toBe('Filme');
    expect(sourceLabel({ ...place, season: 2, episode: 5 })).toBe('T2:E5');
    expect(sourceLabel({ ...place, role: 'custom', slot: '720p' })).toBe('Filme, 720p');
    expect(sourceLabel({ ...place, season: 1, episode: 1, role: 'custom', slot: '1080p' })).toBe('T1:E1, 1080p');
  });
  it('só o nome do arquivo, com barra de qualquer lado', () => {
    expect(fileName('Pacote/Sub/ep1.mkv')).toBe('ep1.mkv');
    expect(fileName('Pacote\\ep2.mkv')).toBe('ep2.mkv');
    expect(fileName('solto.mkv')).toBe('solto.mkv');
  });
  it('código curto e contagem concordam', () => {
    expect(shortCode('8bb6e723' + 'f'.repeat(32))).toBe('8bb6e723…');
    expect(filesText(1)).toBe('1 arquivo');
    expect(filesText(3)).toBe('3 arquivos');
  });
  it('episódios em ordem, filme antes', () => {
    const l = (sourceId: number, season: number | null, episode: number | null) => ({ sourceId, season, episode }) as TorrentRefLink;
    expect(sortLinks([l(1, 2, 1), l(2, 1, 3), l(3, null, null), l(4, 1, 2)]).map((x) => x.sourceId)).toEqual([3, 4, 2, 1]);
  });
});

describe('withoutLink', () => {
  const l = (sourceId: number) => ({ sourceId, playableId: 50 + sourceId, role: 'original', slot: null, season: 1, episode: sourceId, fileIndex: sourceId, filePath: `p/${sourceId}.mkv`, fileSize: 10, sourceSize: 10, verified: true }) as TorrentRefLink;
  const ref = (id: number, links: TorrentRefLink[]) => ({ id, name: `r${id}`, links }) as TitleTorrentRefs['refs'][number];
  const d = (refs: TitleTorrentRefs['refs']): TitleTorrentRefs => ({ available: true, refs, unlinked: [] });
  it('tira só a linha e devolve a origem para "Sem referência"', () => {
    const r = withoutLink(d([ref(1, [l(1), l(2)])]), 2);
    expect(r.refs[0]!.links.map((x) => x.sourceId)).toEqual([1]);
    expect(r.unlinked).toEqual([{ sourceId: 2, playableId: 52, role: 'original', slot: null, season: 1, episode: 2, size: 10 }]);
  });
  it('a única linha do grupo leva o grupo junto, e os outros ficam', () => {
    const r = withoutLink(d([ref(1, [l(1)]), ref(2, [l(2)])]), 1);
    expect(r.refs.map((x) => x.id)).toEqual([2]);
  });
  it('origem que não está na lista: nada muda', () => {
    const x = d([ref(1, [l(1)])]);
    expect(withoutLink(x, 99)).toBe(x);
  });
});
