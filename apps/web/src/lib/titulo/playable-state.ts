import type { Slot, VersionState } from '@friend-cine/shared';

/** `sources`, quando há o detalhe do playable: a API só dá `masterUrl` com versão pronta e áudio resolvido. */
type Input = { originalState: VersionState | null; versions?: { state: VersionState }[]; sources?: { masterUrl: string | null }[] };

/** "T2:E3" */
export const episodeLabel = (seasonNumber: number, number: number): string => `T${seasonNumber}:E${number}`;

export const NO_READY_VERSION = 'Nenhuma versão pronta';
const IN_PREPARATION = 'Versões em preparo';
const AUDIO_IN_PREPARATION = 'Áudio em preparo';
/** Rótulos de estado de versão, os mesmos no editor e na fila. */
export const versionStateText: Record<VersionState, string> = { off: 'Desligada', queued: 'Na fila', processing: 'Processando', ready: 'Pronta', failed: 'Falhou' };

/** Regra única de "dá para assistir": uma versão pronta, em qualquer posição; com as fontes, também o master (o áudio). */
export function watchState({ originalState, versions = [], sources }: Input): { canWatch: boolean; reason: string | null } {
  const states = [originalState, ...versions.map((v) => v.state)];
  if (states.includes('ready')) {
    if (!sources || sources.some((s) => s.masterUrl !== null)) return { canWatch: true, reason: null };
    return { canWatch: false, reason: AUDIO_IN_PREPARATION };
  }
  if (states.some((s) => s === 'queued' || s === 'processing')) return { canWatch: false, reason: IN_PREPARATION };
  return { canWatch: false, reason: NO_READY_VERSION };
}

/** Temporada que a série e o editor abrem: a de menor número com algum episódio com arquivo; nenhuma tem, a primeira (0 sem temporadas). */
export function openingSeasonId(seasons: { id: number; number: number; episodesWithFile: number }[]): number {
  const byNumber = seasons.toSorted((a, b) => a.number - b.number);
  return (byNumber.find((s) => s.episodesWithFile > 0) ?? byNumber[0])?.id ?? 0;
}

/** Por que o botão principal está desligado na temporada aberta, pelo estado real dos episódios dela. */
export function seasonWhy(episodes: { playableId: number | null; state: VersionState | null }[]): string {
  const withFile = episodes.filter((e) => e.playableId !== null);
  if (withFile.some((e) => e.state === 'queued' || e.state === 'processing')) return IN_PREPARATION;
  return withFile.length ? NO_READY_VERSION : 'Nenhum episódio desta temporada tem arquivo ainda';
}

const premiere = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }); // UTC: 'AAAA-MM-DD' é meia-noite UTC, e em fuso negativo mostraria o dia anterior

/** Texto de episódio que o TMDB conhece e o acervo não tem. `today` é a data local em AAAA-MM-DD (strings comparam como datas). */
export function missingEpisodeLabel(airDate: string | null, today: string): string {
  return airDate !== null && airDate > today ? `Estreia em ${premiere.format(new Date(airDate))}` : 'Ainda não está no acervo';
}

/** Fonte que a sala toca: a original se ela tem master; senão a primeira com master (a API zera o `masterUrl` sem versão pronta). */
export function pickRoomSource<S extends { role: string; masterUrl: string | null }>(sources: S[]): (S & { masterUrl: string }) | null {
  const withMaster = sources.filter((s): s is S & { masterUrl: string } => s.masterUrl !== null);
  return withMaster.find((s) => s.role === 'original') ?? withMaster[0] ?? null;
}

type Size = { width: number | null; height: number | null } | null | undefined;

/** Qualidade pela altura, ou pela largura em 16:9 (filme com faixas pretas: 1920×800 é 1080p). */
export const qualityName = (width: number, height: number) => `${Math.max(height, Math.round((width * 9) / 16))}p`;

/** "Original 1080p" quando a resolução do original é conhecida; as outras posições já são a qualidade. */
export function slotName(slot: Slot, size?: Size): string {
  if (slot !== 'original') return slot;
  return size?.width && size.height ? `Original ${qualityName(size.width, size.height)}` : 'Original';
}

/** "Original 1080p pronto", "1080p em preparo"; versão desligada não aparece. */
export function versionLabel(slot: Slot, state: VersionState, size?: Size): string | null {
  const words: Record<VersionState, string | null> = { off: null, queued: 'em preparo', processing: 'em preparo', ready: 'pronto', failed: 'falhou' };
  const word = words[state];
  return word && `${slotName(slot, size)} ${word}`;
}
