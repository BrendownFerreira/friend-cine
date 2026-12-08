import { formatGb, missingBytes, noSpaceMessage, type DiskSchema, type Torrent, type TorrentFile } from '@friend-cine/shared';
import type { z } from 'zod';
import { formatBytes } from '../ui/format';

/** Leitura do disco do servidor (`getDisk`). */
export type Disk = z.infer<typeof DiskSchema>;

export type TreeNode =
  | { type: 'file'; name: string; file: TorrentFile }
  | { type: 'folder'; name: string; path: string; size: number; children: TreeNode[] };

/** Árvore de pastas pelo `path` (separador `/`). A pasta raiz única do torrent não vira nível; pastas antes dos arquivos. */
export function fileTree(files: TorrentFile[]): TreeNode[] {
  const parts = files.map((f) => ({ file: f, segs: f.path.split('/').filter(Boolean) }));
  const root = parts[0]?.segs[0];
  const strip = parts.length > 0 && parts.every((p) => p.segs.length > 1 && p.segs[0] === root) ? 1 : 0;
  const top: TreeNode[] = [];
  for (const { file, segs } of parts) {
    const rel = segs.slice(strip);
    let level = top;
    let path = '';
    for (const seg of rel.slice(0, -1)) {
      path += `${seg}/`;
      let folder = level.find((n): n is Extract<TreeNode, { type: 'folder' }> => n.type === 'folder' && n.name === seg);
      if (!folder) level.push((folder = { type: 'folder', name: seg, path, size: 0, children: [] }));
      folder.size += file.size;
      level = folder.children;
    }
    level.push({ type: 'file', name: rel.at(-1) ?? file.path, file });
  }
  const order = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => Number(b.type === 'folder') - Number(a.type === 'folder')); // estável: mantém a ordem do torrent
    for (const n of nodes) if (n.type === 'folder') order(n.children);
  };
  order(top);
  return top;
}

/** Ids já marcados e que podem ser escolhidos. */
export const defaultChosen = (files: TorrentFile[]): number[] => files.filter((f) => f.chosen && !f.lockedReason).map((f) => f.id);

/** A escolha parte do padrão do servidor uma vez, e só quando os arquivos já chegaram (o `progress` em `choosing` vem antes da recarga, com a lista vazia). */
export const shouldSeedChoice = (state: Torrent['state'], files: TorrentFile[], seeded: boolean): boolean => state === 'choosing' && files.length > 0 && !seeded;

export const chosenTotal = (files: TorrentFile[], ids: Set<number>): number => files.reduce((sum, f) => sum + (ids.has(f.id) ? f.size : 0), 0);

/** Rodapé da escolha: uma frase só (o disco entra quando foi lido; o livre usa o mesmo formato da mensagem de falta de espaço). */
export const footerText = (chosenBytes: number, disk: Disk | null): string =>
  `Escolhido: ${formatBytes(chosenBytes)}${disk?.free != null ? ` · Livre no servidor: ${formatGb(disk.free)}` : ''}`;

/** Aviso após colar um magnet: o servidor devolve o card existente quando o link já estava na lista. */
export const magnetNotice = (returnedId: number, knownIds: number[]): string =>
  knownIds.includes(returnedId) ? 'Esse link já estava nos torrents.' : 'Link magnético adicionado aos torrents.';

/** Explica o que "Dispensar" faz num torrent que falhou; cancelado não tem o que apagar. */
export const dismissNote = (state: Torrent['state']): string | null => (state === 'failed' ? 'Dispensar apaga o que já foi baixado.' : null);

/** Por que não dá para baixar `total` bytes; nulo quando cabe (ou quando o disco não foi lido). */
export function startBlock(disk: Disk | null, total: number): string | null {
  if (!disk) return null;
  const missing = missingBytes(disk, total);
  return missing > 0 ? noSpaceMessage(missing, disk.reserve) : null;
}

export const isTorrentFile = (file: File): boolean => /\.torrent$/i.test(file.name);

const NO_SOURCE_AFTER_MS = 20_000;

export function stateLabel(t: Torrent, now = Date.now()): string {
  switch (t.state) {
    case 'metadata':
      return t.peers === 0 && now - Date.parse(t.createdAt) >= NO_SOURCE_AFTER_MS ? 'Ninguém compartilhando agora; continuo procurando' : 'Buscando o conteúdo do torrent…';
    case 'choosing': return 'Escolha o que baixar';
    case 'queued': return 'Na fila do servidor';
    case 'downloading': return 'Baixando';
    case 'paused': return 'Pausado';
    case 'delivering': return 'Entregando à Entrada';
    case 'done': return t.videosInIncoming > 0 ? `${t.videosInIncoming} ${t.videosInIncoming === 1 ? 'vídeo' : 'vídeos'} na Entrada` : 'Concluído';
    case 'failed': return t.error ?? 'Falhou';
    case 'canceled': return 'Cancelado';
  }
}
