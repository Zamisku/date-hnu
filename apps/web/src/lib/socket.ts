import { io, type Socket } from 'socket.io-client';
import { tokenStore } from '../api/client';

let socket: Socket | null = null;

/** Vitest sets this so unit tests can exercise reconnect logic without a live server. */
const REALTIME_SOCKET_TEST_FLAG = '__PM_ENABLE_REALTIME_SOCKET__';

function canUseRealtimeSocket(): boolean {
  if (typeof window === 'undefined') return false;
  if (import.meta.env.MODE === 'test') {
    return Reflect.get(globalThis, REALTIME_SOCKET_TEST_FLAG) === true;
  }
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  return true;
}

export function connectSocket(token?: string | null): Socket | null {
  if (!canUseRealtimeSocket()) return null;

  const resolvedToken = (token ?? tokenStore.access)?.trim() || null;
  if (!resolvedToken) {
    disconnectSocket();
    return null;
  }

  if (socket) {
    if (socket.connected) {
      socket.disconnect();
    }
    socket.connect();
    return socket;
  }

  socket = io({
    path: '/socket.io',
    auth: (cb) => cb({ token: tokenStore.access ?? '' }),
    autoConnect: true,
    reconnection: true,
  });
  return socket;
}

export function getSocket(): Socket | null {
  if (!canUseRealtimeSocket()) return null;

  const currentToken = tokenStore.access?.trim() || null;
  if (!currentToken) {
    if (socket) disconnectSocket();
    return null;
  }

  if (!socket) return connectSocket(currentToken);
  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}
