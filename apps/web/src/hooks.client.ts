import type { ClientInit } from '@sveltejs/kit/hooks';
import { useMockJobsSocket, type JobsSocket } from './lib/socket-jobs';

// O Kit espera este init antes de montar a primeira rota: no modo mock o MSW já está de pé quando o layout pede dados.
export const init: ClientInit = async () => {
  if (import.meta.env.MODE !== 'mock') return;
  const [{ startMocks }, { jobsSocketMock }] = await Promise.all([import('./mocks/browser'), import('./mocks/jobs-socket')]);
  useMockJobsSocket(jobsSocketMock as unknown as JobsSocket);
  try {
    await startMocks();
  } catch (e) {
    // o service worker exige contexto seguro (localhost ou https): aberto por IP da rede, o app sobe sem mocks
    console.error('Modo simulado indisponível: não foi possível registrar o service worker (use localhost ou https). O app abre sem dados simulados.', e);
  }
};
