import type { Activity, ActivityAction, ActivityEntity } from '@friend-cine/shared';

// artigo + nome de cada entidade, para a frase "Ana descartou o arquivo da entrada"
export const entityNames: Record<ActivityEntity, string> = {
  title: 'título', season: 'temporada', episode: 'episódio', playable: 'vídeo', source: 'arquivo de origem', version: 'versão',
  audio_track: 'faixa de áudio', subtitle_track: 'legenda', job: 'tarefa', incoming: 'arquivo da entrada', room: 'sala',
  collection: 'coleção', category: 'categoria', genre: 'gênero', tag: 'tag', torrent: 'torrent', account: 'conta', role: 'cargo', session: 'sessão', setting: 'configuração',
  invite: 'convite',
};
const article: Record<ActivityEntity, 'o' | 'a'> = {
  title: 'o', season: 'a', episode: 'o', playable: 'o', source: 'o', version: 'a', audio_track: 'a', subtitle_track: 'a', job: 'a', incoming: 'o', room: 'a', collection: 'a',
  category: 'a', genre: 'o', tag: 'a', torrent: 'o', account: 'a', role: 'o', session: 'a', setting: 'a', invite: 'o',
};
const verbs: Record<ActivityAction, string> = {
  create: 'criou', update: 'editou', delete: 'apagou', classify: 'classificou', discard: 'descartou', upload: 'enviou', replace: 'trocou',
  activate: 'ativou', deactivate: 'desligou', cancel: 'cancelou', retry: 'reiniciou', download: 'baixou', login: 'iniciou', logout: 'encerrou',
};

/** "Ana descartou o arquivo da entrada" */
export const sentence = (a: Pick<Activity, 'actor' | 'entity' | 'action'>) => `${a.actor} ${verbs[a.action]} ${article[a.entity]} ${entityNames[a.entity]}`;

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
/** "Hoje", "Ontem" ou a data por extenso, no fuso local. */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(now)) return 'Hoje';
  if (dayKey(d) === dayKey(yesterday)) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}

/** Agrupa por dia, do mais novo para o mais antigo (ordena antes, sem depender de como a lista chegou). */
export function groupByDay(items: Activity[], now = new Date()): { label: string; items: Activity[] }[] {
  const groups: { label: string; items: Activity[] }[] = [];
  for (const a of items.toSorted((x, y) => Date.parse(y.at) - Date.parse(x.at))) {
    const label = dayLabel(a.at, now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(a);
    else groups.push({ label, items: [a] });
  }
  return groups;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Valor como texto: lista de objetos com nome (coleções) mostra os nomes, não [object Object]. */
export function formatValue(v: unknown): string {
  if (v === undefined || v === null) return 'nada';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (Array.isArray(v)) return v.length ? v.map((x) => (isRecord(x) && typeof x.name === 'string' ? x.name : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : 'nada';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** Só os campos cujo valor mudou; valor que não é objeto vira o campo "valor". */
export function changedFields(before: unknown, after: unknown): { field: string; before: unknown; after: unknown }[] {
  const b = isRecord(before) ? before : before == null ? {} : { valor: before };
  const a = isRecord(after) ? after : after == null ? {} : { valor: after };
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]))
    .map((field) => ({ field, before: b[field], after: a[field] }));
}
