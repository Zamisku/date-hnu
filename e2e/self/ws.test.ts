import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server as SocketIOServer } from 'socket.io';
import type { Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  closeSockets,
  connectWs,
  emitAck,
  waitForDisconnect,
  waitForEvent,
} from '../src/ws.js';

describe('self: Socket.IO ws helpers against ephemeral port-0 server', () => {
  let httpServer: http.Server;
  let ioServer: SocketIOServer;
  let wsUrl = '';
  const openSockets: ClientSocket[] = [];

  beforeAll(async () => {
    httpServer = http.createServer();
    ioServer = new SocketIOServer(httpServer, {
      path: '/socket.io',
      cors: { origin: '*' },
    });

    ioServer.use((socket, next) => {
      const token = socket.handshake.auth?.token;
      if (token === 'valid-token' || token === 'kick-me') {
        next();
        return;
      }
      next(new Error('Unauthorized'));
    });

    ioServer.on('connection', (socket) => {
      const token = socket.handshake.auth?.token;
      if (token === 'kick-me') {
        setTimeout(() => socket.disconnect(true), 20);
        return;
      }

      socket.on('ping:echo', (payload: { msg: string }, ack?: (res: unknown) => void) => {
        if (ack) {
          ack({ ok: true, echo: payload.msg });
        }
      });

      socket.on('trigger:burst', () => {
        socket.emit('message:new', { id: 1, tag: 'skip' });
        socket.emit('message:new', { id: 2, tag: 'target' });
      });
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    wsUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await closeSockets(...openSockets.splice(0, openSockets.length));
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      ioServer.close(() => resolve());
    });
  });

  it('connectWs connects with a valid token', async () => {
    const socket = await connectWs('valid-token', { url: wsUrl });
    openSockets.push(socket);
    expect(socket.connected).toBe(true);
  });

  it('connectWs rejects cleanly on invalid token without hanging', async () => {
    await expect(
      connectWs('bad-token', { url: wsUrl, timeoutMs: 2000 }),
    ).rejects.toThrow(/Unauthorized/i);
  });

  it('waitForEvent filters events by predicate and resolves matching payload', async () => {
    const socket = await connectWs('valid-token', { url: wsUrl });
    openSockets.push(socket);

    const waiter = waitForEvent<{ id: number; tag: string }>(
      socket,
      'message:new',
      (p) => p.tag === 'target',
      2000,
    );
    socket.emit('trigger:burst');
    const received = await waiter;
    expect(received).toEqual({ id: 2, tag: 'target' });
  });

  it('waitForEvent rejects with timeout error when event does not arrive', async () => {
    const socket = await connectWs('valid-token', { url: wsUrl });
    openSockets.push(socket);

    await expect(
      waitForEvent(socket, 'never:emitted', undefined, 100),
    ).rejects.toThrow(/Timed out waiting for WS event "never:emitted"/);
  });

  it('emitAck resolves with server ack and waitForDisconnect observes server kick', async () => {
    const socket = await connectWs('valid-token', { url: wsUrl });
    openSockets.push(socket);

    const ack = await emitAck<{ ok: boolean; echo: string }>(
      socket,
      'ping:echo',
      { msg: 'hello' },
    );
    expect(ack).toEqual({ ok: true, echo: 'hello' });

    const kicked = await connectWs('kick-me', { url: wsUrl });
    openSockets.push(kicked);
    const reason = await waitForDisconnect(kicked, 2000);
    expect(typeof reason).toBe('string');
    expect(kicked.connected).toBe(false);
  });

  it('closeSockets disconnects all connected clients safely', async () => {
    const s1 = await connectWs('valid-token', { url: wsUrl });
    const s2 = await connectWs('valid-token', { url: wsUrl });
    expect(s1.connected).toBe(true);
    expect(s2.connected).toBe(true);

    await closeSockets(s1, s2, null, undefined);
    expect(s1.connected).toBe(false);
    expect(s2.connected).toBe(false);
  });
});
