import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
// import relativo: o config carrega antes do alias e sem exigir o dist/ do shared
import { mockPlugin } from './vite.mock.ts';
import { iconesPlugin } from './vite.icones.ts';
import { BACKEND_PREFIXES } from '../../packages/shared/src/api/prefixes.ts';

const api = `http://localhost:${process.env.PORT ?? 4000}`;

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)), // o Kit usa o cwd quando o vitest da raiz carrega este config
  // Kit 3 não lê mais svelte.config.js: a configuração entra pelo plugin.
  // SPA: a API serve build/ e devolve index.html em qualquer rota desconhecida.
  plugins: [
    iconesPlugin(fileURLToPath(new URL('./static', import.meta.url))),
    sveltekit({ adapter: adapter({ fallback: 'index.html' }) }),
    ...(mode === 'mock' ? [mockPlugin()] : []),
  ],
  // @friend-cine/shared: dev, teste e build usam a fonte TS, sem exigir dist/.
  // (resolve.conditions substitui as condições padrão do Vite e quebra o build do Kit)
  resolve: { alias: { '@friend-cine/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) } },
  // O nó da sala (hls.js, ~520 kB minificado) passa de 500 kB. Dividir com import() não adianta:
  // o hls.js continua sendo um chunk de ~520 kB e a sala sempre precisa dele. Limite acima do tamanho atual.
  build: { chunkSizeWarningLimit: 700 },
  // modo mock: sem API, o MSW e o plugin respondem tudo
  server: mode === 'mock' ? {} : {
    // todos os prefixos do backend (API, mídia, imagens, uploads, socket) vêm do shared.
    // Chave com ^ é regex: o prefixo inteiro, para "/apiario" (rota do SPA) não ir para a API.
    proxy: Object.fromEntries(
      BACKEND_PREFIXES.map((p) => [`^${p.replace('.', '[.]')}(?:[/?]|$)`, p === '/socket.io' ? { target: api, ws: true } : api]),
    ),
  },
}));
