import { GB, type Torrent, type TorrentFile } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { chosenTotal, defaultChosen, dismissNote, fileTree, footerText, isTorrentFile, magnetNotice, shouldSeedChoice, startBlock, stateLabel, type Disk } from './torrent-view';

const file = (id: number, path: string, extra: Partial<TorrentFile> = {}): TorrentFile =>
  ({ id, index: id - 1, path, size: id * 100, kind: 'video', chosen: true, lockedReason: null, ...extra });
const torrent = (extra: Partial<Torrent> = {}): Torrent =>
  ({
    id: 1, infoHash: 'a'.repeat(40), name: 'Filme', origin: 'magnet', state: 'metadata', totalSize: 0, chosenSize: 0, downloaded: 0, rate: 0, peers: 3, etaSeconds: null,
    error: null, videosInIncoming: 0, addedBy: 'Ana', files: [], createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:00:00.000Z', ...extra,
  });

describe('fileTree', () => {
  it('a pasta raiz única do torrent não vira nível extra', () => {
    const tree = fileTree([file(1, 'Filme/Filme.mkv'), file(2, 'Filme/Subs/pt.srt'), file(3, 'Filme/Filme.nfo')]);
    expect(tree.map((n) => [n.type, n.name])).toEqual([['folder', 'Subs'], ['file', 'Filme.mkv'], ['file', 'Filme.nfo']]);
    const subs = tree[0]!;
    expect(subs.type === 'folder' && subs.children.map((c) => c.name)).toEqual(['pt.srt']);
    expect(subs.type === 'folder' && subs.size).toBe(200);
  });

  it('o tamanho da pasta soma todos os arquivos dela', () => {
    const tree = fileTree([file(1, 'Filme/Filme.mkv'), file(2, 'Filme/Subs/pt.srt'), file(3, 'Filme/Subs/en.srt')]);
    const subs = tree[0]!;
    expect(subs.type === 'folder' && subs.size).toBe(500);
  });

  it('com mais de uma pasta na raiz, todas viram nível', () => {
    const tree = fileTree([file(1, 'A/x.mkv'), file(2, 'B/y.mkv')]);
    expect(tree.map((n) => n.name)).toEqual(['A', 'B']);
  });

  it('arquivo na raiz fica solto e impede a raiz única de sumir', () => {
    const tree = fileTree([file(1, 'Filme/Filme.mkv'), file(2, 'solto.srt')]);
    expect(tree.map((n) => [n.type, n.name])).toEqual([['folder', 'Filme'], ['file', 'solto.srt']]);
  });

  it('um arquivo só, na raiz, é um nó solto', () => {
    expect(fileTree([file(1, 'Filme.mkv')]).map((n) => [n.type, n.name])).toEqual([['file', 'Filme.mkv']]);
  });
});

describe('escolha', () => {
  const files = [file(1, 'a.mkv'), file(2, 'b.mkv', { chosen: false }), file(3, 'c.srt', { lockedReason: 'Maior que 2 MB' }), file(4, 'd.srt')];
  it('defaultChosen traz os marcados e destravados', () => expect(defaultChosen(files)).toEqual([1, 4]));
  it('chosenTotal soma só os ids dados', () => {
    expect(chosenTotal(files, new Set([1, 4]))).toBe(500);
    expect(chosenTotal(files, new Set())).toBe(0);
    expect(chosenTotal(files, new Set([99]))).toBe(0);
  });
});

describe('shouldSeedChoice', () => {
  const files = [file(1, 'a.mkv')];
  it('sequência da API: progresso em choosing sem arquivos não semeia; a recarga com arquivos semeia', () => {
    expect(shouldSeedChoice('choosing', [], false)).toBe(false);
    expect(shouldSeedChoice('choosing', files, false)).toBe(true);
  });
  it('semeia uma vez só e só em choosing', () => {
    expect(shouldSeedChoice('choosing', files, true)).toBe(false);
    expect(shouldSeedChoice('metadata', files, false)).toBe(false);
  });
});

describe('magnetNotice e dismissNote', () => {
  it('magnet repetido devolve o card existente e o aviso diz isso', () => {
    expect(magnetNotice(7, [3, 7])).toBe('Esse link já estava nos torrents.');
    expect(magnetNotice(8, [3, 7])).toBe('Link magnético adicionado aos torrents.');
    expect(magnetNotice(1, [])).toBe('Link magnético adicionado aos torrents.');
  });
  it('só o torrent que falhou explica o que o dispensar apaga', () => {
    expect(dismissNote('failed')).toBe('Dispensar apaga o que já foi baixado.');
    for (const s of ['canceled', 'done', 'choosing', 'downloading'] as const) expect(dismissNote(s)).toBeNull();
  });
});

describe('startBlock', () => {
  const disk = (free: number): Disk => ({ free, total: 480 * GB, reserve: 10 * GB, committed: 0 });
  it('sem leitura do disco, não bloqueia', () => expect(startBlock(null, 999 * GB)).toBeNull());
  it('cabe: nulo, inclusive no limite exato', () => {
    expect(startBlock(disk(120 * GB), 4 * GB)).toBeNull();
    expect(startBlock(disk(14 * GB), 4 * GB)).toBeNull();
  });
  it('não cabe: a mensagem de espaço', () => {
    expect(startBlock(disk(6 * GB), 4 * GB)).toBe('Sem espaço no servidor: faltam 8 GB (o servidor guarda 10 GB de reserva)');
  });
});

describe('footerText', () => {
  const disk = (free: number | null): Disk => ({ free, total: 480 * GB, reserve: 10 * GB, committed: 0 });
  it('uma frase só, com o disco quando ele foi lido', () => {
    expect(footerText(4 * GB, disk(120 * GB))).toBe('Escolhido: 4 GB · Livre no servidor: 120 GB');
  });
  it('o livre usa o formato da mensagem de espaço (0,5 GB e 1500 GB)', () => {
    expect(footerText(0, disk(0.5 * GB))).toBe('Escolhido: 0 B · Livre no servidor: 0,5 GB');
    expect(footerText(0, disk(1500 * GB))).toBe('Escolhido: 0 B · Livre no servidor: 1500 GB');
  });
  it('sem leitura do disco, só o escolhido', () => {
    expect(footerText(0, null)).toBe('Escolhido: 0 B');
    expect(footerText(4 * GB, disk(null))).toBe('Escolhido: 4 GB');
  });
});

describe('isTorrentFile', () => {
  it('olha a extensão sem diferenciar caixa', () => {
    expect(isTorrentFile(new File([], 'a.torrent'))).toBe(true);
    expect(isTorrentFile(new File([], 'A.TORRENT'))).toBe(true);
    expect(isTorrentFile(new File([], 'a.mkv'))).toBe(false);
    expect(isTorrentFile(new File([], 'torrent'))).toBe(false);
  });
});

describe('stateLabel', () => {
  const t0 = Date.parse('2026-12-08T10:00:00.000Z');
  it('metadata: busca e, passados 20 s sem pares, avisa', () => {
    expect(stateLabel(torrent({ peers: 0 }), t0 + 19_999)).toBe('Buscando o conteúdo do torrent…');
    expect(stateLabel(torrent({ peers: 0 }), t0 + 20_000)).toBe('Ninguém compartilhando agora; continuo procurando');
    expect(stateLabel(torrent({ peers: 2 }), t0 + 60_000)).toBe('Buscando o conteúdo do torrent…');
  });
  it('os demais estados', () => {
    const l = (state: Torrent['state'], extra: Partial<Torrent> = {}) => stateLabel(torrent({ state, ...extra }), t0);
    expect(l('choosing')).toBe('Escolha o que baixar');
    expect(l('queued')).toBe('Na fila do servidor');
    expect(l('downloading')).toBe('Baixando');
    expect(l('paused')).toBe('Pausado');
    expect(l('delivering')).toBe('Entregando à Entrada');
    expect(l('done', { videosInIncoming: 1 })).toBe('1 vídeo na Entrada');
    expect(l('done', { videosInIncoming: 2 })).toBe('2 vídeos na Entrada');
    expect(l('done', { videosInIncoming: 0 })).toBe('Concluído');
    expect(l('failed', { error: 'Sem espaço' })).toBe('Sem espaço');
    expect(l('canceled')).toBe('Cancelado');
  });
});
