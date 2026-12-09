import { z } from 'zod';
import { JobState, JobTargetType, TorrentState } from '../domain/enums.js';
import { ChatMessageSchema, MemberSchema, OpenSuggestionSchema, ROOM_SUGGESTIONS_MAX, RoomPassword, RoomSchema, RoomStateSchema } from '../domain/room.js';

const empty = z.object({});

export const RoomClientEvents = {
  /** o nome do membro vem da conta da sessão, nunca do pedido */
  'room:join': z.object({ roomId: z.string().min(1), ownerKey: z.string().max(128).optional(), password: RoomPassword.optional() }),
  'room:play': empty,
  'room:pause': empty,
  'room:seek': z.object({ position: z.number().nonnegative() }),
  'room:buffering': empty,
  'room:ready': empty,
  'room:chat': z.object({ text: z.string().min(1).max(500) }),
  /** só o dono: libera (true) ou trava (false) os controles para os outros */
  'room:controls': z.object({ open: z.boolean() }),
  /** trocar o vídeo da sala / sugerir um vídeo no chat */
  'room:switch': z.object({ playableId: z.number().int().positive() }),
  'room:suggest': z.object({ playableId: z.number().int().positive() }),
  /** o vídeo chegou ao fim no player de quem manda */
  'room:ended': empty,
  /** cancela a contagem para o próximo episódio */
  'room:upnext-cancel': empty,
  'time:ping': z.object({ sentAt: z.number() }),
} as const;

export const RoomServerEvents = {
  /** só para quem entrou */
  'room:welcome': z.object({
    room: RoomSchema,
    members: z.array(MemberSchema),
    history: z.array(ChatMessageSchema).max(20),
    state: RoomStateSchema,
    suggestions: z.array(OpenSuggestionSchema).max(ROOM_SUGGESTIONS_MAX),
  }),
  'room:switched': z.object({ room: RoomSchema }),
  'room:state': RoomStateSchema,
  'room:members': z.object({ members: z.array(MemberSchema) }),
  'room:chat': ChatMessageSchema,
  'room:closed': z.object({ reason: z.enum(['closed', 'video_deleted', 'empty']) }),
  'time:pong': z.object({ sentAt: z.number(), serverAt: z.number() }),
  'room:error': z.object({ code: z.enum(['ROOM_NOT_FOUND', 'INVALID', 'RATE_LIMIT', 'FORBIDDEN', 'INTERNAL', 'PASSWORD_REQUIRED', 'PASSWORD_WRONG', 'PASSWORD_LOCKED', 'VIDEO_NOT_FOUND', 'VIDEO_NOT_READY']), message: z.string() }),
} as const;

const jobLink = {
  jobId: z.number().int().positive(),
  playableId: z.number().int().positive().nullable(),
  targetType: JobTargetType.nullable(),
  targetId: z.number().int().nullable(),
};

export const JobServerEvents = {
  'jobs:progress': z.object({
    ...jobLink,
    state: JobState,
    progress: z.number().min(0).max(1),
    fps: z.number().nullable(),
    etaSeconds: z.number().nullable(),
  }),
  'jobs:changed': z.object(jobLink),
  'torrents:progress': z.object({
    torrentId: z.number().int().positive(),
    state: TorrentState,
    downloaded: z.number().int().nonnegative(),
    rate: z.number().int().nonnegative(),
    peers: z.number().int().nonnegative(),
    etaSeconds: z.number().nullable(),
  }),
  'torrents:changed': z.object({ torrentId: z.number().int().positive() }),
} as const;
