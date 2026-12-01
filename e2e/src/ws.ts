import { io, type Socket } from 'socket.io-client';
import { E2E_CONFIG } from './config.js';

export interface ConnectWsOptions {
  url?: string;
  path?: string;
  timeoutMs?: number;
  transports?: Array<'websocket' | 'polling'>;
}

export function connectWs(
  token: string,
  opts: ConnectWsOptions = {},
): Promise<Socket> {
  const url = opts.url ?? E2E_CONFIG.wsUrl;
  const path = opts.path ?? '/socket.io';
  const timeoutMs = opts.timeoutMs ?? E2E_CONFIG.requestTimeoutMs;

  return new Promise<Socket>((resolve, reject) => {
    const socket = io(url, {
      path,
      auth: { token },
      reconnection: false,
      transports: opts.transports,
      timeout: timeoutMs,
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.disconnect();
      reject(new Error(`WebSocket connection timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const onConnect = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(socket);
    };

    const onConnectError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.disconnect();
      reject(err);
    };

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
  });
}

export function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  predicate?: (payload: T) => boolean,
  timeoutMs: number = E2E_CONFIG.requestTimeoutMs,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.off(event, handler);
      reject(
        new Error(`Timed out waiting for WS event "${event}" after ${timeoutMs}ms`),
      );
    }, timeoutMs);

    const handler = (payload: T) => {
      try {
        if (predicate && !predicate(payload)) return;
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      } catch (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.off(event, handler);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };

    socket.on(event, handler);
  });
}

export function waitForDisconnect(
  socket: Socket,
  timeoutMs: number = E2E_CONFIG.requestTimeoutMs,
): Promise<string> {
  if (socket.disconnected) {
    return Promise.resolve('disconnected');
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.off('disconnect', onDisconnect);
      reject(
        new Error(`Timed out waiting for WS disconnect after ${timeoutMs}ms`),
      );
    }, timeoutMs);

    const onDisconnect = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off('disconnect', onDisconnect);
      resolve(reason);
    };

    socket.on('disconnect', onDisconnect);
  });
}

export function emitAck<T = unknown>(
  socket: Socket,
  event: string,
  payload?: unknown,
  timeoutMs: number = E2E_CONFIG.requestTimeoutMs,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new Error(`Timed out waiting for WS ack on "${event}" after ${timeoutMs}ms`),
      );
    }, timeoutMs);

    const callback = (response: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(response);
    };

    if (payload === undefined) {
      socket.emit(event, callback);
    } else {
      socket.emit(event, payload, callback);
    }
  });
}

export async function closeSockets(
  ...sockets: Array<Socket | null | undefined>
): Promise<void> {
  for (const socket of sockets) {
    if (!socket) continue;
    socket.removeAllListeners();
    if (socket.connected || socket.active) {
      socket.disconnect();
    }
  }
}
