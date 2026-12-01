import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenStore } from '../api/client';
import { connectSocket, disconnectSocket, getSocket } from './socket';

type Handler = (...args: unknown[]) => void;

interface FakeSocket {
  connected: boolean;
  active: boolean;
  on: (event: string, handler: Handler) => FakeSocket;
  off: (event: string, handler: Handler) => FakeSocket;
  removeAllListeners: () => FakeSocket;
  disconnect: () => FakeSocket;
  connect: () => FakeSocket;
  emit: ReturnType<typeof vi.fn>;
  trigger: (event: string, ...args: unknown[]) => void;
}

const ioMock = vi.hoisted(() => vi.fn());

vi.mock('socket.io-client', () => ({
  io: ioMock,
}));

const TEST_FLAG = '__PM_ENABLE_REALTIME_SOCKET__';

function createFakeSocket(): FakeSocket {
  const listeners = new Map<string, Set<Handler>>();
  const socket: FakeSocket = {
    connected: true,
    active: true,
    on(event, handler) {
      const set = listeners.get(event) ?? new Set<Handler>();
      set.add(handler);
      listeners.set(event, set);
      return socket;
    },
    off(event, handler) {
      listeners.get(event)?.delete(handler);
      return socket;
    },
    removeAllListeners() {
      listeners.clear();
      return socket;
    },
    disconnect() {
      socket.connected = false;
      return socket;
    },
    connect() {
      socket.connected = true;
      for (const handler of [...(listeners.get('connect') ?? [])]) handler();
      return socket;
    },
    emit: vi.fn(),
    trigger(event, ...args) {
      for (const handler of [...(listeners.get(event) ?? [])]) handler(...args);
    },
  };
  return socket;
}

const created: FakeSocket[] = [];

function enableSocketTests() {
  Reflect.set(globalThis, TEST_FLAG, true);
}

function disableSocketTests() {
  Reflect.deleteProperty(globalThis, TEST_FLAG);
}

describe('socket', () => {
  beforeEach(() => {
    created.length = 0;
    localStorage.clear();
    tokenStore.clear();
    enableSocketTests();
    ioMock.mockReset();
    ioMock.mockImplementation(() => {
      const socket = createFakeSocket();
      created.push(socket);
      return socket;
    });
    disconnectSocket();
  });

  afterEach(() => {
    disconnectSocket();
    tokenStore.clear();
    localStorage.clear();
    disableSocketTests();
    ioMock.mockReset();
  });

  it('sends the latest access token from an auth callback on every connection attempt', () => {
    tokenStore.set('fresh', 'refresh-1');
    connectSocket('stale');

    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(ioMock).toHaveBeenCalledWith({
      path: '/socket.io',
      auth: expect.any(Function),
      autoConnect: true,
      reconnection: true,
    });

    const auth = ioMock.mock.calls[0][0].auth as (cb: (data: { token: string }) => void) => void;
    let token = '';
    auth((data) => {
      token = data.token;
    });
    expect(token).toBe('fresh');

    tokenStore.set('rotated', 'refresh-2');
    auth((data) => {
      token = data.token;
    });
    expect(token).toBe('rotated');

    tokenStore.clear();
    auth((data) => {
      token = data.token;
    });
    expect(token).toBe('');
  });

  it('keeps one socket and its listeners when the access token changes', () => {
    tokenStore.set('access-1', 'refresh-1');
    const first = connectSocket('access-1');
    const sock = created[0];
    expect(first).toBe(sock);

    const onNotification = vi.fn();
    sock.on('notification:new', onNotification);
    sock.on('connect', () => {
      sock.emit('conversation:join', { conversationId: 'conv-1' });
    });
    const removeAll = vi.spyOn(sock, 'removeAllListeners');

    tokenStore.set('access-2', 'refresh-2');
    expect(connectSocket('access-2')).toBe(sock);
    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(removeAll).not.toHaveBeenCalled();
    expect(sock.connected).toBe(true);
    expect(sock.emit).toHaveBeenCalledWith('conversation:join', { conversationId: 'conv-1' });

    sock.trigger('notification:new', { id: 'n1' });
    expect(onNotification).toHaveBeenCalledWith({ id: 'n1' });
  });

  it('reconnects a disconnected socket without removing listeners', () => {
    tokenStore.set('access-1', 'refresh-1');
    connectSocket('access-1');
    const sock = created[0];
    sock.connected = false;
    const disconnect = vi.spyOn(sock, 'disconnect');
    const connect = vi.spyOn(sock, 'connect');
    const onNotification = vi.fn();
    sock.on('notification:new', onNotification);

    tokenStore.set('access-2', 'refresh-2');
    expect(connectSocket('access-2')).toBe(sock);
    expect(disconnect).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(1);

    sock.trigger('notification:new');
    expect(onNotification).toHaveBeenCalledTimes(1);
  });

  it('returns the same socket from getSocket after a silent token refresh', () => {
    tokenStore.set('access-1', 'refresh-1');
    const first = getSocket();
    const disconnect = vi.spyOn(created[0], 'disconnect');

    tokenStore.set('access-2', 'refresh-2');
    expect(getSocket()).toBe(first);
    expect(disconnect).not.toHaveBeenCalled();
    expect(ioMock).toHaveBeenCalledTimes(1);
  });

  it('destroys the socket only on logout or when auth is cleared', () => {
    tokenStore.set('access-1', 'refresh-1');
    connectSocket('access-1');
    const sock = created[0];
    const onNotification = vi.fn();
    sock.on('notification:new', onNotification);
    const removeAll = vi.spyOn(sock, 'removeAllListeners');
    const disconnect = vi.spyOn(sock, 'disconnect');

    disconnectSocket();
    expect(removeAll).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);

    sock.trigger('notification:new');
    expect(onNotification).not.toHaveBeenCalled();

    tokenStore.set('access-2', 'refresh-2');
    expect(connectSocket('access-2')).toBe(created[1]);
    expect(ioMock).toHaveBeenCalledTimes(2);

    tokenStore.clear();
    expect(getSocket()).toBeNull();
    expect(connectSocket(null)).toBeNull();
    expect(connectSocket('   ')).toBeNull();
  });

  it('does not open a socket in tests unless the unit-test flag is set', () => {
    disableSocketTests();
    tokenStore.set('access-1', 'refresh-1');
    expect(connectSocket('access-1')).toBeNull();
    expect(getSocket()).toBeNull();
    expect(ioMock).not.toHaveBeenCalled();
  });
});
