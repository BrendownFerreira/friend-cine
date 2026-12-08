import type { Torrent, TorrentFile } from '@friend-cine/shared';
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import TorrentCard from './TorrentCard.svelte';

// Renderização no servidor: não há DOM para montar (jsdom + `mount` pediria a condição `browser` do Svelte, que muda a configuração do build).
// Cobre os botões por estado; a semeadura da escolha é testada pela função pura `shouldSeedChoice` (torrent-view.test.ts).
const file = (id: number): TorrentFile => ({ id, index: id - 1, path: `Filme/f${id}.mkv`, size: 100, kind: 'video', chosen: true, lockedReason: null });
const torrent = (extra: Partial<Torrent> = {}): Torrent => ({
  id: 1, infoHash: 'a'.repeat(40), name: 'Filme', origin: 'magnet', state: 'metadata', totalSize: 0, chosenSize: 0, downloaded: 0, rate: 0, peers: 3, etaSeconds: null,
  error: null, videosInIncoming: 0, addedBy: 'Ana', files: [], createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:00:00.000Z', ...extra,
});
const html = (t: Torrent) => render(TorrentCard, { props: { torrent: t, disk: null, busy: false, error: '', onstart: vi.fn(), onaction: vi.fn() } }).body;
const labels = (body: string) => [...body.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, '').trim());
const NOTE = 'Dispensar apaga o que já foi baixado.';

describe('TorrentCard: id do IMDb', () => {
  it('na escolha, o campo opcional aparece antes do Baixar e não vira botão', () => {
    const body = html(torrent({ state: 'choosing', files: [file(1)] }));
    expect(body).toContain('Id do IMDb (opcional)');
    expect(body.indexOf('Id do IMDb (opcional)')).toBeLessThan(body.indexOf('Baixar'));
    expect(labels(body)).toEqual(['Cancelar', 'Baixar']);
  });
  it('fora da escolha, o campo não aparece', () => {
    expect(html(torrent({ state: 'downloading', chosenSize: 100 }))).not.toContain('Id do IMDb');
  });
});

describe('TorrentCard: botões por estado', () => {
  it('failed: só "Dispensar", com a frase do que ele apaga', () => {
    const body = html(torrent({ state: 'failed', error: 'Erro do Transmission' }));
    expect(labels(body)).toEqual(['Dispensar']);
    expect(body).toContain(NOTE);
  });
  it('canceled e done: só "Dispensar", sem a frase', () => {
    for (const state of ['canceled', 'done'] as const) {
      const body = html(torrent({ state }));
      expect(labels(body)).toEqual(['Dispensar']);
      expect(body).not.toContain(NOTE);
    }
  });
  it('os outros estados seguem como estavam', () => {
    expect(labels(html(torrent({ state: 'metadata' })))).toEqual(['Cancelar']);
    expect(labels(html(torrent({ state: 'choosing', files: [file(1)] })))).toEqual(['Cancelar', 'Baixar']);
    expect(labels(html(torrent({ state: 'downloading', chosenSize: 100 })))).toEqual(['Pausar', 'Cancelar']);
    expect(labels(html(torrent({ state: 'paused', chosenSize: 100 })))).toEqual(['Retomar', 'Cancelar']);
  });
});
