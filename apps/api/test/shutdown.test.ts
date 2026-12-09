import type { AddressInfo } from 'node:net';
import { io as connect } from 'socket.io-client';
import { expect, it } from 'vitest';
import { attachSocket } from '../src/socket.js';
import { accountSession } from './auth.helpers.js';
import { makeRoomsApp } from './rooms.helpers.js';

it('app.close() não espera um navegador conectado em /jobs', async () => {
  const { app, db } = await makeRoomsApp();
  await app.ready();
  attachSocket(app.server, app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  const { cookie } = await accountSession(app, db, { permissions: ['queue.manage'] });
  const socket = connect(`http://127.0.0.1:${port}/jobs`, { transports: ['websocket'], reconnection: false, extraHeaders: { cookie } });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const t0 = Date.now();
  await app.close();
  socket.disconnect();
  expect(Date.now() - t0).toBeLessThan(3000);
}, 15_000);
