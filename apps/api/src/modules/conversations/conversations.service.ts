import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

const userPick = { id: true, username: true } as const;

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(userId: string) {
    const rows = await this.prisma.conversation.findMany({
      where: { OR: [{ userLowId: userId }, { userHighId: userId }] },
      include: {
        userLow: { select: userPick },
        userHigh: { select: userPick },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { body: true, createdAt: true },
        },
      },
    });
    const ids = rows.map((row) => row.id);
    const unread = ids.length
      ? await this.prisma.message.groupBy({
          by: ['conversationId'],
          where: {
            conversationId: { in: ids },
            readAt: null,
            senderId: { not: userId },
          },
          _count: true,
        })
      : [];
    const unreadOf = new Map(
      unread.map((row) => [row.conversationId, row._count]),
    );
    return rows
      .map((row) => this.toSummary(row, userId, unreadOf.get(row.id) ?? 0))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  async open(userId: string, otherId: string) {
    if (otherId === userId) throw new BadRequestException('不能给自己发消息');
    const other = await this.prisma.user.findFirst({
      where: { id: otherId, status: 'active' },
      select: userPick,
    });
    if (!other) throw new NotFoundException('用户不存在或已停用');
    const [userLowId, userHighId] =
      userId < otherId ? [userId, otherId] : [otherId, userId];
    const row = await this.prisma.conversation.upsert({
      where: { userLowId_userHighId: { userLowId, userHighId } },
      create: { userLowId, userHighId },
      update: {},
      include: {
        userLow: { select: userPick },
        userHigh: { select: userPick },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { body: true, createdAt: true },
        },
      },
    });
    const unread = await this.prisma.message.count({
      where: {
        conversationId: row.id,
        readAt: null,
        senderId: { not: userId },
      },
    });
    return this.toSummary(row, userId, unread);
  }

  async messages(conversationId: string, userId: string) {
    await this.ensureMember(conversationId, userId);
    await this.prisma.message.updateMany({
      where: { conversationId, senderId: { not: userId }, readAt: null },
      data: { readAt: new Date() },
    });
    await this.prisma.notification.updateMany({
      where: {
        userId,
        type: 'chat.message',
        targetKey: conversationId,
        readAt: null,
      },
      data: { readAt: new Date() },
    });
    const rows = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        senderId: true,
        body: true,
        readAt: true,
        createdAt: true,
      },
    });
    return rows.reverse();
  }

  async send(conversationId: string, userId: string, body: string) {
    const conversation = await this.ensureMember(conversationId, userId);
    const text = body.trim();
    if (!text) throw new BadRequestException('请填写消息内容');
    const message = await this.prisma.message.create({
      data: { conversationId, senderId: userId, body: text },
      select: {
        id: true,
        senderId: true,
        body: true,
        readAt: true,
        createdAt: true,
      },
    });
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: message.createdAt },
    });
    const otherId =
      conversation.userLowId === userId
        ? conversation.userHighId
        : conversation.userLowId;
    const me = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true },
    });
    await this.notifications.notify([
      {
        userId: otherId,
        type: 'chat.message',
        title: `${me?.username ?? '有人'} 发来一条消息`,
        body: text.slice(0, 80),
        link: `/messages?id=${conversationId}`,
        targetKey: conversationId,
      },
    ]);
    return message;
  }

  private async ensureMember(conversationId: string, userId: string) {
    const row = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!row || (row.userLowId !== userId && row.userHighId !== userId)) {
      throw new ForbiddenException('无权查看这个会话');
    }
    return row;
  }

  private toSummary(
    row: {
      id: string;
      userLow: { id: string; username: string };
      userHigh: { id: string; username: string };
      messages: { body: string; createdAt: Date }[];
      lastMessageAt: Date;
    },
    userId: string,
    unread: number,
  ) {
    const other = row.userLow.id === userId ? row.userHigh : row.userLow;
    const last = row.messages[0];
    return {
      id: row.id,
      other,
      lastBody: last?.body ?? '',
      lastMessageAt: (last?.createdAt ?? row.lastMessageAt).toISOString(),
      unread,
    };
  }
}
