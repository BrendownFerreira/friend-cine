import { z } from 'zod';

/** Senha opcional da sala: só dígitos ASCII, guardada como texto (`007` ≠ `7`). */
export const RoomPassword = z.string().regex(/^\d{6}$/);

export const RoomSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  playableId: z.number().int().positive(),
  titleName: z.string(),
  /** ex.: "T1:E3"; nulo para filme */
  episodeLabel: z.string().nullable(),
  posterUrl: z.string().nullable(),
  memberCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  /** a senha em si nunca sai do servidor */
  hasPassword: z.boolean(),
});
export type Room = z.infer<typeof RoomSchema>;

/** `owner`: quem criou a sala (reconhecido pela chave de dono guardada no navegador dele) */
export const MemberSchema = z.object({ id: z.string().min(1), nickname: z.string(), buffering: z.boolean(), owner: z.boolean() });
export type Member = z.infer<typeof MemberSchema>;

/** O que se sugere para a sala assistir: o vídeo, como a sala o mostra. */
export const RoomSuggestionSchema = RoomSchema.pick({ playableId: true, titleName: true, episodeLabel: true, posterUrl: true });
export type RoomSuggestion = z.infer<typeof RoomSuggestionSchema>;

export const OpenSuggestionSchema = RoomSuggestionSchema.extend({ nickname: z.string() });
export type OpenSuggestion = z.infer<typeof OpenSuggestionSchema>;

export const ROOM_SUGGESTIONS_MAX = 10;

/** Soma `s` ao fim; o mesmo `playableId` sai do lugar antigo; guarda as 10 últimas. Não muda `list`. */
export function mergeSuggestion<T extends { playableId: number }>(list: readonly T[], s: T): T[] {
  return [...list.filter((x) => x.playableId !== s.playableId), s].slice(-ROOM_SUGGESTIONS_MAX);
}

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  nickname: z.string(),
  text: z.string(),
  at: z.number(),
  suggestion: RoomSuggestionSchema.optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const RoomStateSchema = z.object({
  playing: z.boolean(),
  /** segundos */
  position: z.number(),
  /** ms, relógio do servidor */
  at: z.number(),
  rate: z.number(),
  /** ids dos membros que ainda estão carregando */
  waitingFor: z.array(z.string()),
  /** escolha do dono: todos controlam play, pausa e posição (padrão) ou só ele */
  controlsOpen: z.boolean(),
  /** o vídeo acabou e a sala espera a próxima escolha */
  finished: z.boolean(),
  /** contagem para o próximo episódio; `at` em ms, relógio do servidor */
  upNext: z.object({ playableId: z.number().int().positive(), label: z.string(), at: z.number() }).nullable(),
});
export type RoomState = z.infer<typeof RoomStateSchema>;

/** Sala recém-criada: só quem cria recebe a chave de dono. */
export const CreatedRoomSchema = RoomSchema.extend({ ownerKey: z.string().min(1) });
export type CreatedRoom = z.infer<typeof CreatedRoomSchema>;

/**
 * Quem pode dar play, pausar e mudar a posição. Com os controles travados, só o dono; mas sem o dono na sala
 * todos controlam, para a sala não ficar presa.
 */
export function canControl(state: Pick<RoomState, 'controlsOpen'>, members: Pick<Member, 'id' | 'owner'>[], memberId: string | null): boolean {
  if (state.controlsOpen || !members.some((m) => m.owner)) return true;
  return members.some((m) => m.id === memberId && m.owner);
}
