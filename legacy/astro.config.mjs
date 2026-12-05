// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

const backend = `http://localhost:${process.env.PORT || 4000}`;

// https://astro.build/config
export default defineConfig({
  output: 'server',
  // Fora de public/ para o build não copiar os filmes de public/videos para dist/.
  publicDir: './src/public',
  // 'middleware': o build é montado dentro do Express (server/index.js),
  // então frontend + API + socket rodam numa porta só.
  adapter: node({
    mode: 'middleware'
  }),
  server: {
    port: 3000,
    host: true
  },
  devToolbar: {
    enabled: false
  },
  vite: {
    plugins: [tailwindcss()],
    server: {
      fs: {
        allow: ['..']
      },
      // Em `astro dev` (porta 3000) as URLs relativas vão para o backend.
      proxy: {
        '/api': backend,
        '/videos': backend,
        '/socket.io': { target: backend, ws: true }
      }
    }
  }
});
