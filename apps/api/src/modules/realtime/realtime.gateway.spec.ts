import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../prisma/prisma.service';
import { ConversationsService } from '../conversations/conversations.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

describe('RealtimeGateway', () => {
  let gateway: RealtimeGateway;
  let verifyAsyncMock: jest.Mock;
  let userFindUniqueMock: jest.Mock;
  let memberFindUniqueMock: jest.Mock;
  let sendMock: jest.Mock;
  let markReadMock: jest.Mock;
  let realtimeService: RealtimeService;

  const validConvId = '11111111-1111-4111-8111-111111111111';

  beforeEach(async () => {
    verifyAsyncMock = jest.fn();
    userFindUniqueMock = jest.fn();
    memberFindUniqueMock = jest.fn();
    sendMock = jest.fn();
    markReadMock = jest.fn();

    const moduleRef = await Test.createTestingModule({
      providers: [
        RealtimeGateway,
        RealtimeService,
        {
          provide: JwtService,
          useValue: { verifyAsync: verifyAsyncMock },
        },
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique: userFindUniqueMock },
            conversationMember: { findUnique: memberFindUniqueMock },
          },
        },
        {
          provide: ConversationsService,
          useValue: {
            send: sendMock,
            markRead: markReadMock,
          },
        },
      ],
    }).compile();

    gateway = moduleRef.get(RealtimeGateway);
    realtimeService = moduleRef.get(RealtimeService);
    userFindUniqueMock.mockResolvedValue({
      id: 'u-1',
      username: 'alice',
      status: 'active',
    });
  });

  function makeSocket(overrides?: {
    authToken?: unknown;
    headerAuth?: unknown;
    user?: { id: string; username: string };
  }) {
    const joinMock = jest.fn().mockResolvedValue(undefined);
    const leaveMock = jest.fn().mockResolvedValue(undefined);
    const disconnectMock = jest.fn();
    const emitMock = jest.fn();
    const socket = {
      handshake: {
        auth:
          overrides?.authToken !== undefined
            ? { token: overrides.authToken }
            : {},
        headers:
          overrides?.headerAuth !== undefined
            ? { authorization: overrides.headerAuth }
            : {},
      },
      data: overrides?.user ? { user: overrides.user } : {},
      join: joinMock,
      leave: leaveMock,
      disconnect: disconnectMock,
      emit: emitMock,
    } as unknown as Socket;
    return { socket, joinMock, leaveMock, disconnectMock, emitMock };
  }

  describe('afterInit & handshake auth middleware', () => {
    it('registers server on RealtimeService and authenticates valid active user via auth.token or Bearer header', async () => {
      let middleware!: (socket: Socket, next: (err?: Error) => void) => void;
      const serverMock = {
        use: jest.fn((fn: typeof middleware) => {
          middleware = fn;
        }),
      } as unknown as Server;

      gateway.afterInit(serverMock);
      expect(realtimeService.getServer()).toBe(serverMock);

      verifyAsyncMock.mockResolvedValue({ sub: 'u-1', username: 'alice' });
      userFindUniqueMock.mockResolvedValue({
        id: 'u-1',
        username: 'alice',
        status: 'active',
      });

      const { socket: sock1 } = makeSocket({ authToken: 'jwt-token-1' });
      await new Promise<void>((resolve, reject) => {
        middleware(sock1, (err) => (err ? reject(err) : resolve()));
      });
      expect((sock1.data as { user?: unknown }).user).toEqual({
        id: 'u-1',
        username: 'alice',
      });

      const { socket: sock2 } = makeSocket({
        headerAuth: 'Bearer jwt-token-2',
      });
      await new Promise<void>((resolve, reject) => {
        middleware(sock2, (err) => (err ? reject(err) : resolve()));
      });
      expect(verifyAsyncMock).toHaveBeenLastCalledWith('jwt-token-2', {
        secret: expect.any(String) as string,
      });
    });

    it('rejects missing token, invalid JWT, and disabled users', async () => {
      let middleware!: (socket: Socket, next: (err?: Error) => void) => void;
      const serverMock = {
        use: jest.fn((fn: typeof middleware) => {
          middleware = fn;
        }),
      } as unknown as Server;
      gateway.afterInit(serverMock);

      const errNoToken = await new Promise<Error | undefined>((resolve) => {
        middleware(makeSocket().socket, resolve);
      });
      expect(errNoToken?.message).toBe('Unauthorized');

      verifyAsyncMock.mockRejectedValueOnce(new Error('bad jwt'));
      const errBadJwt = await new Promise<Error | undefined>((resolve) => {
        middleware(makeSocket({ authToken: 'bad' }).socket, resolve);
      });
      expect(errBadJwt?.message).toBe('Unauthorized');

      verifyAsyncMock.mockResolvedValueOnce({ sub: 'u-dis', username: 'dis' });
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-dis',
        username: 'dis',
        status: 'disabled',
      });
      const errDisabled = await new Promise<Error | undefined>((resolve) => {
        middleware(makeSocket({ authToken: 'ok-jwt' }).socket, resolve);
      });
      expect(errDisabled?.message).toBe('Unauthorized');
    });
  });

  describe('handleConnection', () => {
    it('joins user:<userId> room for authenticated socket and disconnects unauthenticated socket', async () => {
      const authed = makeSocket({
        user: { id: 'u-1', username: 'alice' },
      });
      await gateway.handleConnection(authed.socket);
      expect(authed.joinMock).toHaveBeenCalledWith('user:u-1');
      expect(authed.disconnectMock).not.toHaveBeenCalled();

      const anon = makeSocket();
      await gateway.handleConnection(anon.socket);
      expect(anon.disconnectMock).toHaveBeenCalledWith(true);
      expect(anon.joinMock).not.toHaveBeenCalled();
    });
  });

  describe('conversation:join', () => {
    it('joins the user room and conv room only for an active member, and leaves if membership disappears', async () => {
      const sock = makeSocket({ user: { id: 'u-1', username: 'alice' } });

      await expect(
        gateway.handleJoinConversation(sock.socket, {
          conversationId: 'not-uuid',
        }),
      ).resolves.toEqual({ ok: false, error: 'Invalid conversationId' });
      expect(sock.joinMock).not.toHaveBeenCalled();

      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        gateway.handleJoinConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: false, error: '无权加入该会话' });
      expect(sock.joinMock).toHaveBeenCalledWith('user:u-1');
      expect(sock.joinMock).not.toHaveBeenCalledWith(`conv:${validConvId}`);

      sock.joinMock.mockClear();
      sock.disconnectMock.mockClear();
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-1',
        status: 'disabled',
      });
      await expect(
        gateway.handleJoinConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: false, error: 'Unauthorized' });
      expect(sock.disconnectMock).toHaveBeenCalledWith(true);
      expect(sock.joinMock).toHaveBeenCalledWith('user:u-1');
      expect(sock.joinMock).not.toHaveBeenCalledWith(`conv:${validConvId}`);
      expect(memberFindUniqueMock).toHaveBeenCalledTimes(1);

      sock.joinMock.mockClear();
      memberFindUniqueMock.mockResolvedValue({ userId: 'u-1' });
      await expect(
        gateway.handleJoinConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: true, conversationId: validConvId });
      expect(sock.joinMock).toHaveBeenCalledWith('user:u-1');
      expect(sock.joinMock).toHaveBeenCalledWith(`conv:${validConvId}`);
      expect(sock.leaveMock).not.toHaveBeenCalled();

      sock.joinMock.mockClear();
      memberFindUniqueMock.mockReset();
      memberFindUniqueMock
        .mockResolvedValueOnce({ userId: 'u-1' })
        .mockResolvedValueOnce(null);
      await expect(
        gateway.handleJoinConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: false, error: '无权加入该会话' });
      expect(sock.joinMock).toHaveBeenCalledWith(`conv:${validConvId}`);
      expect(sock.leaveMock).toHaveBeenCalledWith(`conv:${validConvId}`);
    });
  });

  describe('message:send', () => {
    it('validates payload, delegates to ConversationsService.send, and catches errors cleanly', async () => {
      const sock = makeSocket({ user: { id: 'u-1', username: 'alice' } });

      const invalid = await gateway.handleSendMessage(sock.socket, {
        conversationId: validConvId,
        body: '   ',
      });
      expect(invalid).toEqual({ ok: false, error: '无效的消息参数' });
      expect(sock.emitMock).toHaveBeenCalledWith('ws:error', {
        message: '无效的消息参数',
      });

      const tooLong = await gateway.handleSendMessage(sock.socket, {
        conversationId: validConvId,
        body: 'a'.repeat(2001),
      });
      expect(tooLong).toEqual({ ok: false, error: '无效的消息参数' });
      expect(sendMock).not.toHaveBeenCalled();

      sendMock.mockResolvedValueOnce({ id: 'm-1', body: 'hello' });
      const ok = await gateway.handleSendMessage(sock.socket, {
        conversationId: validConvId,
        body: 'hello',
      });
      expect(ok).toEqual({ ok: true, message: { id: 'm-1', body: 'hello' } });
      expect(sendMock).toHaveBeenCalledWith(validConvId, 'u-1', 'hello');

      sendMock.mockRejectedValueOnce(new Error('无权查看这个会话'));
      const denied = await gateway.handleSendMessage(sock.socket, {
        conversationId: validConvId,
        body: 'hello',
      });
      expect(denied).toEqual({ ok: false, error: '无权查看这个会话' });
      expect(sock.emitMock).toHaveBeenLastCalledWith('ws:error', {
        message: '无权查看这个会话',
      });

      sendMock.mockClear();
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-1',
        status: 'disabled',
      });
      const disabled = await gateway.handleSendMessage(sock.socket, {
        conversationId: validConvId,
        body: 'hello',
      });
      expect(disabled).toEqual({ ok: false, error: 'Unauthorized' });
      expect(sock.disconnectMock).toHaveBeenCalledWith(true);
      expect(sendMock).not.toHaveBeenCalled();
    });
  });

  describe('conversation:read', () => {
    it('validates conversationId, delegates to ConversationsService.markRead, and catches errors', async () => {
      const sock = makeSocket({ user: { id: 'u-1', username: 'alice' } });

      await expect(
        gateway.handleReadConversation(sock.socket, { conversationId: 'bad' }),
      ).resolves.toEqual({ ok: false, error: 'Invalid conversationId' });
      expect(markReadMock).not.toHaveBeenCalled();

      markReadMock.mockResolvedValueOnce({ ok: true });
      await expect(
        gateway.handleReadConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: true, conversationId: validConvId });
      expect(markReadMock).toHaveBeenCalledWith(validConvId, 'u-1');

      markReadMock.mockRejectedValueOnce(new Error('无权查看这个会话'));
      await expect(
        gateway.handleReadConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: false, error: '无权查看这个会话' });
      expect(sock.emitMock).toHaveBeenLastCalledWith('ws:error', {
        message: '无权查看这个会话',
      });

      markReadMock.mockClear();
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-1',
        status: 'disabled',
      });
      await expect(
        gateway.handleReadConversation(sock.socket, {
          conversationId: validConvId,
        }),
      ).resolves.toEqual({ ok: false, error: 'Unauthorized' });
      expect(sock.disconnectMock).toHaveBeenCalledWith(true);
      expect(markReadMock).not.toHaveBeenCalled();
    });
  });
});
