import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { isUUID } from 'class-validator';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../prisma/prisma.service';
import { ConversationsService } from '../conversations/conversations.service';
import { RealtimeService } from './realtime.service';

export interface SocketUser {
  id: string;
  username: string;
}

interface SocketDataWithUser {
  user?: SocketUser;
}

@WebSocketGateway({
  path: '/socket.io',
  cors: {
    origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  },
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly conversations: ConversationsService,
  ) {}

  afterInit(server: Server): void {
    this.realtime.setServer(server);
    server.use((socket, next) => {
      void this.authenticateSocket(socket)
        .then(() => next())
        .catch((err: unknown) => {
          next(err instanceof Error ? err : new Error('Unauthorized'));
        });
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const data = client.data as SocketDataWithUser;
    let user = data.user;
    if (!user) {
      try {
        await this.authenticateSocket(client);
        user = data.user;
      } catch {
        client.disconnect(true);
        return;
      }
    }
    if (!user) {
      client.disconnect(true);
      return;
    }
    await client.join(`user:${user.id}`);
  }

  handleDisconnect(_client: Socket): void {
    // Socket.IO cleans up room memberships automatically on disconnect.
    void _client;
  }

  @SubscribeMessage('conversation:join')
  async handleJoinConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { conversationId?: unknown } | undefined,
  ) {
    const user = (client.data as SocketDataWithUser).user;
    if (!user) {
      client.disconnect(true);
      return { ok: false, error: 'Unauthorized' };
    }
    const conversationId =
      typeof payload?.conversationId === 'string' ? payload.conversationId : '';
    if (!isUUID(conversationId)) {
      return { ok: false, error: 'Invalid conversationId' };
    }

    await client.join(`user:${user.id}`);
    if (!(await this.ensureActiveUser(client, user.id))) {
      return { ok: false, error: 'Unauthorized' };
    }

    const member = await this.findMembership(conversationId, user.id);
    if (!member) {
      return { ok: false, error: '无权加入该会话' };
    }

    await client.join(`conv:${conversationId}`);

    const stillMember = await this.findMembership(conversationId, user.id);
    if (!stillMember) {
      await client.leave(`conv:${conversationId}`);
      return { ok: false, error: '无权加入该会话' };
    }

    return { ok: true, conversationId };
  }

  @SubscribeMessage('message:send')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: { conversationId?: unknown; body?: unknown } | undefined,
  ) {
    const user = (client.data as SocketDataWithUser).user;
    if (!user) {
      client.disconnect(true);
      return { ok: false, error: 'Unauthorized' };
    }
    if (!(await this.ensureActiveUser(client, user.id))) {
      return { ok: false, error: 'Unauthorized' };
    }
    const conversationId =
      typeof payload?.conversationId === 'string' ? payload.conversationId : '';
    const body = typeof payload?.body === 'string' ? payload.body : '';
    if (!isUUID(conversationId) || !body.trim() || body.length > 2000) {
      const message = '无效的消息参数';
      client.emit('ws:error', { message });
      return { ok: false, error: message };
    }

    try {
      const message = await this.conversations.send(
        conversationId,
        user.id,
        body,
      );
      return { ok: true, message };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '发送失败';
      this.logger.warn(`WS message:send failed for ${user.id}: ${message}`);
      client.emit('ws:error', { message });
      return { ok: false, error: message };
    }
  }

  @SubscribeMessage('conversation:read')
  async handleReadConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { conversationId?: unknown } | undefined,
  ) {
    const user = (client.data as SocketDataWithUser).user;
    if (!user) {
      client.disconnect(true);
      return { ok: false, error: 'Unauthorized' };
    }
    if (!(await this.ensureActiveUser(client, user.id))) {
      return { ok: false, error: 'Unauthorized' };
    }
    const conversationId =
      typeof payload?.conversationId === 'string' ? payload.conversationId : '';
    if (!isUUID(conversationId)) {
      return { ok: false, error: 'Invalid conversationId' };
    }

    try {
      await this.conversations.markRead(conversationId, user.id);
      return { ok: true, conversationId };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '操作失败';
      this.logger.warn(
        `WS conversation:read failed for ${user.id}: ${message}`,
      );
      client.emit('ws:error', { message });
      return { ok: false, error: message };
    }
  }

  private async ensureActiveUser(
    client: Socket,
    userId: string,
  ): Promise<boolean> {
    const dbUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (!dbUser || dbUser.status !== 'active') {
      client.disconnect(true);
      return false;
    }
    return true;
  }

  private findMembership(conversationId: string, userId: string) {
    return this.prisma.conversationMember.findUnique({
      where: {
        conversationId_userId: { conversationId, userId },
      },
      select: { userId: true },
    });
  }

  private extractToken(socket: Socket): string | null {
    const authToken = socket.handshake.auth?.token as unknown;
    if (typeof authToken === 'string' && authToken.trim()) {
      const trimmed = authToken.trim();
      const match = /^bearer\s+(.+)$/i.exec(trimmed);
      return match ? match[1].trim() : trimmed;
    }

    const headerAuth = socket.handshake.headers?.authorization;
    if (typeof headerAuth === 'string' && headerAuth.trim()) {
      const match = /^bearer\s+(.+)$/i.exec(headerAuth.trim());
      if (match && match[1].trim()) {
        return match[1].trim();
      }
    }
    return null;
  }

  private async authenticateSocket(socket: Socket): Promise<void> {
    const token = this.extractToken(socket);
    if (!token) {
      throw new Error('Unauthorized');
    }

    let payload: { sub?: string; username?: string };
    try {
      payload = await this.jwt.verifyAsync<{ sub?: string; username?: string }>(
        token,
        {
          secret:
            process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me',
        },
      );
    } catch {
      throw new Error('Unauthorized');
    }

    if (!payload?.sub || typeof payload.sub !== 'string') {
      throw new Error('Unauthorized');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, username: true, status: true },
    });
    if (!user || user.status !== 'active') {
      throw new Error('Unauthorized');
    }

    (socket.data as SocketDataWithUser).user = {
      id: user.id,
      username: user.username,
    };
  }
}
