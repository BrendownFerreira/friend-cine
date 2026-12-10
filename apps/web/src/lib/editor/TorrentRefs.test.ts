import type { SessionAccount, TitleTorrentRefs, TorrentRef, TorrentRefLink } from '@friend-cine/shared';
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { account } from '../auth/actor';
import RefGroups from './RefGroups.svelte';
import TorrentRefs from './TorrentRefs.svelte';

// Renderização no servidor, como TorrentCard.test.ts: cobre o que a lista mostra em cada estado e a regra de permissão.
// Abrir os diálogos, consultar e ligar são conferidos no navegador (os efeitos não rodam no servidor).
const link = (extra: Partial<TorrentRefLink> = {}): TorrentRefLink => ({
  sourceId: 1, playableId: 1, role: 'original', slot: null, season: 2, episode: 1, fileIndex: 0, filePath: 'Pacote/Sub/Serie.S02E01.mkv', fileSize: 100, sourceSize: 100, verified: true, ...extra,
});
const ref = (extra: Partial<TorrentRef> = {}): TorrentRef => ({
  id: 1, infoHash: '8bb6e723' + 'a'.repeat(32), name: 'Serie.S02.1080p', magnet: 'magnet:?xt=urn:btih:x', origin: 'magnet', hasTrackers: true, links: [link()],
  createdBy: 'Dono', createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z', ...extra,
});
const data = (extra: Partial<TitleTorrentRefs> = {}): TitleTorrentRefs => ({ available: true, refs: [ref()], unlinked: [], ...extra });
const html = (d: TitleTorrentRefs) =>
  render(RefGroups, { props: { data: d, copiedId: null, oncopy: vi.fn(), onedit: vi.fn(), onswap: vi.fn(), onunlink: vi.fn(), onlink: vi.fn() } }).body;
const labels = (body: string) => [...body.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, '').trim());
const unlinked = { sourceId: 9, playableId: 9, role: 'original' as const, slot: null, season: 1, episode: 4, size: 462_000_000 };

describe('RefGroups', () => {
  it('grupo com nome, código curto, contagem, os dois botões do grupo e, por linha, rótulo, arquivo e as duas ações', () => {
    const body = html(data());
    expect(body).toContain('Serie.S02.1080p');
    expect(body).toContain('código 8bb6e723…');
    expect(body).toContain('1 arquivo');
    expect(body).toContain('T2:E1');
    expect(body).toContain('>Serie.S02E01.mkv<'); // só o nome; o caminho inteiro vai no title
    expect(body).toContain('title="Pacote/Sub/Serie.S02E01.mkv"');
    expect(labels(body)).toEqual(['Copiar link', 'Editar link', 'Trocar', 'Desligar']);
  });
  it('conferido e não conferido saem em texto, não só em cor', () => {
    expect(html(data())).toContain('conferido');
    expect(html(data())).not.toContain('não conferido');
    const body = html(data({ refs: [ref({ links: [link({ verified: false, fileSize: 90 })] })] }));
    expect(body).toContain('não conferido');
    expect(body).toContain('No torrent: 90 B. No servidor: 100 B.');
  });
  it('sem rastreadores: aviso curto com o atalho Editar link', () => {
    expect(html(data())).not.toContain('sem rastreadores');
    const body = html(data({ refs: [ref({ hasTrackers: false })] }));
    expect(body).toContain('só o código do torrent, sem rastreadores');
    expect(labels(body).filter((l) => l === 'Editar link')).toHaveLength(2);
  });
  it('sem referência: lista as origens e oferece Informar link', () => {
    const body = html(data({ refs: [], unlinked: [unlinked] }));
    expect(body).toContain('Sem referência');
    expect(body).toContain('T1:E4');
    expect(body).toContain('original');
    expect(labels(body)).toEqual(['Informar link']);
  });
  it('motor indisponível: esconde Informar link e Trocar, explica, e mantém ver, copiar, editar e desligar', () => {
    const body = html(data({ available: false, unlinked: [unlinked] }));
    expect(body).toContain('precisa do torrent ligado neste servidor');
    expect(labels(body)).toEqual(['Copiar link', 'Editar link', 'Desligar']);
  });
  it('título sem nenhuma origem: estado vazio, sem botão', () => {
    const body = html(data({ refs: [] }));
    expect(body).toContain('ainda não tem arquivos de origem');
    expect(labels(body)).toEqual([]);
  });
  it('origem própria mostra a posição no rótulo', () => {
    const body = html(data({ refs: [], unlinked: [{ ...unlinked, role: 'custom', slot: '720p', season: null, episode: null }] }));
    expect(body).toContain('Filme, 720p');
    expect(body).toContain('arquivo próprio');
  });
});

describe('TorrentRefs: permissão', () => {
  const as = (permissions: SessionAccount['permissions']) => account.set({ id: 1, permissions } as SessionAccount);
  it('some sem torrent.manage', () => {
    as(['catalog.write']);
    expect(render(TorrentRefs, { props: { titleId: 1 } }).body).not.toContain('Origem dos arquivos');
  });
  it('aparece com torrent.manage', () => {
    as(['torrent.manage']);
    expect(render(TorrentRefs, { props: { titleId: 1 } }).body).toContain('Origem dos arquivos');
  });
});
