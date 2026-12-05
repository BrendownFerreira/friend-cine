import { z } from 'zod';

export const RoomSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  playableId: z.number().int().positive(),
  titleName: z.string(),
  /** ex.: "T1:E3"; nulo para filme */
  episodeLabel: z.string().nullable(),
  posterPath: z.string().nullable(),
  memberCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});
export type Room = z.infer<typeof RoomSchema>;

export const MemberSchema = z.object({ id: z.string().min(1), nickname: z.string(), buffering: z.boolean() });
export type Member = z.infer<typeof MemberSchema>;

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  nickname: z.string(),
  text: z.string(),
  at: z.number(),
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
});
export type RoomState = z.infer<typeof RoomStateSchema>;
