import { setupWorker } from 'msw/browser';
import { handlers } from './handlers';

/** Liga o MSW no navegador; mídia e imagens passam direto (o plugin do vite.mock.ts as serve), menos o logo, desenhado pelo handler. */
export const startMocks = () =>
  setupWorker(...handlers).start({ onUnhandledFrame: 'bypass', serviceWorker: { url: '/mockServiceWorker.js' }, quiet: true });
