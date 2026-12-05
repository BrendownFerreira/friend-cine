import { z } from 'zod';
import { JobState } from '../domain/enums.js';

const empty = z.object({});

export const RoomClientEvents = {
  'room:join': z.object({ roomId: z.string(), nickname: z.string().trim().min(1).max(32) }),
  'room:play': empty,
  'room:pause': empty,
  'room:seek': z.object({ position: z.number().nonnegative() }),
  'room:buffering': empty,
  'room:ready': empty,
  'room:chat': z.object({ text: z.string().min(1).max(500) }),
  'time:ping': z.object({ sentAt: z.number() }),
} as const;

export const RoomServerEvents = {
  'room:state': z.object({
    playing: z.boolean(),
    /** segundos */
    position: z.number(),
    /** ms, relógio do servidor */
    at: z.number(),
    rate: z.number(),
    waitingFor: z.array(z.string()),
  }),
  'room:members': z.object({ members: z.array(z.object({ nickname: z.string() })) }),
  'room:chat': z.object({ nickname: z.string(), text: z.string(), at: z.number() }),
  'room:closed': empty,
  'time:pong': z.object({ sentAt: z.number(), serverAt: z.number() }),
  'room:error': z.object({ message: z.string() }),
} as const;

export const JobServerEvents = {
  'jobs:progress': z.object({
    jobId: z.number().int().positive(),
    state: JobState,
    progress: z.number().min(0).max(1),
    fps: z.number().nullable(),
    etaSeconds: z.number().nullable(),
  }),
  'jobs:changed': z.object({ jobId: z.number().int().positive() }),
} as const;
