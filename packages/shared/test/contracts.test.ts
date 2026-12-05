import { describe, it, expect } from 'vitest';
import {
  routes, paginated, ApiErrorSchema, ACTOR_HEADER, ActorSchema, TitleSchema,
  RoomClientEvents, RoomServerEvents, JobServerEvents,
} from '../src/index.js';

describe('contratos', () => {
  it('rotas', () => {
    expect(routes.getTitle.path).toBe('/api/v1/titles/:id');
    expect(routes.activateVersion.method).toBe('POST');
    expect(routes.activateVersion.path).toBe('/api/v1/playables/:id/versions/:slot/activate');
    expect(Object.keys(routes)).toHaveLength(24);
  });
  it('todas as rotas começam em /api/v1', () => {
    for (const r of Object.values(routes)) expect(r.path.startsWith('/api/v1/')).toBe(true);
  });
  it('listas paginadas, com padrão 1/50 e máximo 200', () => {
    expect(routes.listTitles.query.parse({})).toMatchObject({ page: 1, pageSize: 50 });
    expect(routes.listTitles.query.parse({ page: '2', pageSize: '10' })).toMatchObject({ page: 2, pageSize: 10 });
    expect(routes.listTitles.query.safeParse({ pageSize: '201' }).success).toBe(false);
    expect(paginated(TitleSchema).safeParse({ items: [], total: 0 }).success).toBe(true);
  });
  it('erro e apelido', () => {
    expect(ApiErrorSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'Título não encontrado' } }).success).toBe(true);
    expect(ApiErrorSchema.safeParse({ error: { code: 'OUTRO', message: 'x' } }).success).toBe(false);
    expect(ACTOR_HEADER).toBe('x-actor');
    expect(ActorSchema.parse('  Ana ')).toBe('Ana');
    expect(ActorSchema.safeParse('').success).toBe(false);
    expect(ActorSchema.safeParse('x'.repeat(33)).success).toBe(false);
  });
  it('eventos de socket', () => {
    expect(RoomClientEvents['room:chat'].safeParse({ text: '' }).success).toBe(false);
    expect(RoomClientEvents['room:chat'].safeParse({ text: 'oi' }).success).toBe(true);
    expect(RoomClientEvents['room:chat'].safeParse({ text: 'x'.repeat(501) }).success).toBe(false);
    expect(RoomClientEvents['time:ping'].safeParse({ sentAt: 1 }).success).toBe(true);
    expect(RoomServerEvents['room:state'].safeParse({ playing: true, position: 1, at: 2, rate: 1, waitingFor: [] }).success).toBe(true);
    expect(JobServerEvents['jobs:progress'].safeParse({ jobId: 1, state: 'running', progress: 0.5, fps: null, etaSeconds: null }).success).toBe(true);
  });
});
