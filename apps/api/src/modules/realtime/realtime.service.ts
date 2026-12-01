import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  setServer(server: Server): void {
    this.server = server;
  }

  getServer(): Server | null {
    return this.server;
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    if (!this.server || !userId) return;
    this.server.to(`user:${userId}`).emit(event, payload);
  }

  emitToConversation(
    conversationId: string,
    memberUserIds: string[],
    event: string,
    payload: unknown,
  ): void {
    if (!this.server || !conversationId) return;
    const rooms = Array.from(
      new Set([
        `conv:${conversationId}`,
        ...memberUserIds.filter(Boolean).map((id) => `user:${id}`),
      ]),
    );
    this.server.to(rooms).emit(event, payload);
  }

  leaveConversationRoom(userId: string, conversationId: string): void {
    if (!this.server || !userId || !conversationId) return;
    this.server.in(`user:${userId}`).socketsLeave(`conv:${conversationId}`);
  }

  disconnectUser(userId: string): void {
    if (!this.server || !userId) return;
    this.server.in(`user:${userId}`).disconnectSockets(true);
  }
}
