import type { Socket } from 'socket.io-client';
import { connectSocket } from './socket';

export type JobsSocket = Pick<Socket, 'on' | 'off' | 'emit' | 'disconnect' | 'connected'>;

let mock: JobsSocket | undefined;
/** Chamado só pelo modo mock (hooks.client.ts); o build de produção nunca o chama. */
export const useMockJobsSocket = (socket: JobsSocket) => (mock = socket);

/** Socket de /jobs: no modo mock é o falso (src/mocks), senão o real. */
export const jobsSocket = (): JobsSocket => mock ?? connectSocket('/jobs');
