import type { TitleTorrentRefs, TorrentLookup, TorrentRefLink, UnlinkedSource } from '@friend-cine/shared';
import { derived } from 'svelte/store';
import { account, hasPermission } from '../auth/actor';

/** Quem vê (e usa) a seção "Origem dos arquivos" do editor de título. */
export const canManageTorrents = derived(account, (a) => hasPermission(a, 'torrent.manage'));

type Place = Pick<UnlinkedSource, 'role' | 'slot' | 'season' | 'episode'>;

/** "T2:E5", "Filme"; a origem própria leva a posição: "Filme, 720p". */
export function sourceLabel(s: Place): string {
  const base = s.season !== null && s.episode !== null ? `T${s.season}:E${s.episode}` : 'Filme';
  return s.role === 'custom' ? `${base}, ${s.slot ?? 'própria'}` : base;
}

export const sourceRole = (s: Pick<UnlinkedSource, 'role'>) => (s.role === 'original' ? 'original' : 'arquivo próprio');

/** Só o nome do arquivo; o caminho inteiro fica para o `title`. */
export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export const shortCode = (infoHash: string) => `${infoHash.slice(0, 8)}…`;

export const filesText = (n: number) => `${n} ${n === 1 ? 'arquivo' : 'arquivos'}`;

/** Episódios na ordem da série; filme (sem temporada) primeiro. */
export const sortLinks = (links: TorrentRefLink[]) =>
  links.toSorted((a, b) => (a.season ?? -1) - (b.season ?? -1) || (a.episode ?? -1) - (b.episode ?? -1) || a.sourceId - b.sourceId);

/** O estado depois de desligar uma origem, sem esperar nova leitura: a linha sai do grupo (grupo sem linha some) e a origem volta para "Sem referência". */
export function withoutLink(d: TitleTorrentRefs, sourceId: number): TitleTorrentRefs {
  const l = d.refs.flatMap((r) => r.links).find((x) => x.sourceId === sourceId);
  if (!l) return d;
  const refs = d.refs.flatMap((r) => {
    const links = r.links.filter((x) => x.sourceId !== sourceId);
    return links.length === 0 && r.links.length > 0 ? [] : [{ ...r, links }];
  });
  const unlinked = [...d.unlinked, { sourceId, playableId: l.playableId, role: l.role, slot: l.slot, season: l.season, episode: l.episode, size: l.sourceSize }];
  return { ...d, refs, unlinked };
}

/** Origem candidata a ligação: o que o pareamento precisa saber dela. */
export type Candidate = { sourceId: number; label: string; size: number };

export const toCandidate = (s: UnlinkedSource): Candidate => ({ sourceId: s.sourceId, label: sourceLabel(s), size: s.size });
export const linkCandidate = (l: TorrentRefLink): Candidate => ({ sourceId: l.sourceId, label: sourceLabel(l), size: l.sourceSize });

export type LookupFile = TorrentLookup['files'][number];
/** Só vídeo se liga a origem; legenda e o resto ficam de fora. */
export const videoFiles = (lookup: TorrentLookup): LookupFile[] => lookup.files.filter((f) => f.kind === 'video');

/** Origem -> posição do arquivo no torrent; origem ausente fica sem ligar. */
export type Assignment = Record<number, number>;

const tally = (sizes: number[]) => {
  const m = new Map<number, number>();
  for (const s of sizes) m.set(s, (m.get(s) ?? 0) + 1);
  return m;
};

/**
 * Pareia pelo tamanho exato. Só pareia sozinho quando o tamanho é único dos dois lados: com tamanho repetido (episódios do mesmo peso)
 * qualquer escolha seria palpite, então fica para a pessoa. Cada arquivo e cada origem entram em no máximo um par.
 */
export function pairBySize(files: Pick<LookupFile, 'index' | 'size'>[], sources: Pick<Candidate, 'sourceId' | 'size'>[]): Assignment {
  const fileCount = tally(files.map((f) => f.size));
  const sourceCount = tally(sources.map((s) => s.size));
  const out: Assignment = {};
  for (const s of sources) {
    if (sourceCount.get(s.size) !== 1 || fileCount.get(s.size) !== 1) continue;
    out[s.sourceId] = files.find((f) => f.size === s.size)!.index;
  }
  return out;
}

/** Escolhe (ou, com `null`, desmarca) o arquivo de uma origem; o arquivo que estava com outra origem passa para esta. */
export function assign(current: Assignment, sourceId: number, fileIndex: number | null): Assignment {
  const next: Assignment = {};
  for (const [k, v] of Object.entries(current)) if (Number(k) !== sourceId && v !== fileIndex) next[Number(k)] = v;
  if (fileIndex !== null) next[sourceId] = fileIndex;
  return next;
}

/** Os pares do pedido de ligação, na ordem em que as origens aparecem. */
export const linksOf = (sources: Pick<Candidate, 'sourceId'>[], a: Assignment) =>
  sources.flatMap((s) => (a[s.sourceId] === undefined ? [] : [{ sourceId: s.sourceId, fileIndex: a[s.sourceId]! }]));
