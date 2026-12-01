import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { CreateGroupConversationDto } from './dto';

const userPick = { id: true, username: true } as const;

const conversationInclude = {
  userLow: { select: userPick },
  userHigh: { select: userPick },
  members: {
    include: {
      user: { select: { id: true, username: true, email: true } },
    },
    orderBy: { joinedAt: 'asc' as const },
  },
  messages: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      body: true,
      senderId: true,
      createdAt: true,
    },
  },
};

type ConversationWithRelations = {
  id: string;
  type: 'direct' | 'group';
  name: string | null;
  ownerId: string | null;
  userLow: { id: string; username: string } | null;
  userHigh: { id: string; username: string } | null;
  members: Array<{
    userId: string;
    role: 'owner' | 'member';
    lastReadAt: Date | null;
    user: { id: string; username: string; email: string };
  }>;
  messages: Array<{
    id: string;
    body: string;
    senderId: string;
    createdAt: Date;
  }>;
  lastMessageAt: Date;
  updatedAt?: Date;
};

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async list(userId: string) {
    const rows = await this.prisma.conversation.findMany({
      where: { members: { some: { userId } } },
      include: conversationInclude,
    });
    if (rows.length === 0) return [];

    const unreadConditions = rows.map((row) => {
      const myMember = row.members.find((m) => m.userId === userId);
      return {
        conversationId: row.id,
        ...(myMember?.lastReadAt
          ? { createdAt: { gt: myMember.lastReadAt } }
          : {}),
      };
    });

    const unreadMessages = await this.prisma.message.findMany({
      where: {
        senderId: { not: userId },
        OR: unreadConditions,
      },
      select: { conversationId: true },
    });

    const unreadOf = new Map<string, number>();
    for (const msg of unreadMessages) {
      unreadOf.set(
        msg.conversationId,
        (unreadOf.get(msg.conversationId) ?? 0) + 1,
      );
    }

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

    const upserted = await this.prisma.conversation.upsert({
      where: { userLowId_userHighId: { userLowId, userHighId } },
      create: { type: 'direct', userLowId, userHighId },
      update: {},
      select: { id: true },
    });

    await this.prisma.conversationMember.createMany({
      data: [
        { conversationId: upserted.id, userId, role: 'member' },
        { conversationId: upserted.id, userId: otherId, role: 'member' },
      ],
      skipDuplicates: true,
    });

    const row = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: upserted.id },
      include: conversationInclude,
    });

    const myMember = row.members.find((m) => m.userId === userId);
    const unread = await this.prisma.message.count({
      where: {
        conversationId: row.id,
        senderId: { not: userId },
        ...(myMember?.lastReadAt
          ? { createdAt: { gt: myMember.lastReadAt } }
          : {}),
      },
    });
    return this.toSummary(row, userId, unread);
  }

  async createGroup(userId: string, dto: CreateGroupConversationDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('请填写群聊名称');

    const uniqueRequested = Array.from(new Set(dto.memberIds ?? []));
    if (uniqueRequested.length === 0) {
      throw new BadRequestException('请至少选择一名群成员');
    }
    const activeUsers = await this.prisma.user.findMany({
      where: { id: { in: uniqueRequested }, status: 'active' },
      select: { id: true },
    });
    if (activeUsers.length !== uniqueRequested.length) {
      throw new NotFoundException('存在不存在或已停用的成员');
    }

    const otherMemberIds = uniqueRequested.filter((id) => id !== userId);
    const now = new Date();
    const row = await this.prisma.conversation.create({
      data: {
        type: 'group',
        name,
        ownerId: userId,
        members: {
          create: [
            { userId, role: 'owner', lastReadAt: now },
            ...otherMemberIds.map((id) => ({
              userId: id,
              role: 'member' as const,
              lastReadAt: null,
            })),
          ],
        },
      },
      include: conversationInclude,
    });

    await this.audit.write(
      userId,
      'conversation.group.create',
      'conversation',
      row.id,
      `创建群聊「${name}」（${row.members.length} 人）`,
    );

    const summary = this.toSummary(row, userId, 0);
    const allMemberIds = row.members.map((m) => m.userId);
    this.realtime?.emitToConversation(
      row.id,
      allMemberIds,
      'conversation:updated',
      {
        id: row.id,
        conversationId: row.id,
        type: 'group',
        name: row.name,
        ownerId: row.ownerId,
        members: summary.members,
        updatedAt: summary.updatedAt,
      },
    );

    return summary;
  }

  async messages(conversationId: string, userId: string) {
    const conv = await this.ensureMember(conversationId, userId);
    await this.applyMarkRead(conversationId, userId, conv);

    const rows = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        conversationId: true,
        senderId: true,
        sender: { select: userPick },
        body: true,
        readAt: true,
        createdAt: true,
      },
    });
    return rows.reverse();
  }

  async send(conversationId: string, userId: string, body: string) {
    if (body.length > 2000) {
      throw new BadRequestException('消息内容不能超过 2000 字');
    }
    const text = body.trim();
    if (!text) throw new BadRequestException('请填写消息内容');

    const sender = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (!sender || sender.status !== 'active') {
      throw new ForbiddenException('无权发送消息');
    }

    const conversation = await this.ensureMember(conversationId, userId);

    const message = await this.prisma.message.create({
      data: { conversationId, senderId: userId, body: text },
      select: {
        id: true,
        conversationId: true,
        senderId: true,
        sender: { select: userPick },
        body: true,
        readAt: true,
        createdAt: true,
      },
    });

    await Promise.all([
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: message.createdAt },
      }),
      this.prisma.conversationMember.update({
        where: { conversationId_userId: { conversationId, userId } },
        data: { lastReadAt: message.createdAt },
      }),
    ]);

    const activeMembers = await this.prisma.conversationMember.findMany({
      where: { conversationId, user: { status: 'active' } },
      select: { userId: true },
    });
    const activeMemberIds = Array.from(
      new Set(activeMembers.map((m) => m.userId).filter(Boolean)),
    );

    const messagePayload = {
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      sender: message.sender,
      body: message.body,
      readAt: message.readAt ? message.readAt.toISOString() : null,
      createdAt: message.createdAt.toISOString(),
    };

    for (const memberId of activeMemberIds) {
      this.realtime?.emitToUser(memberId, 'message:new', messagePayload);
    }
    this.realtime?.emitToConversation(
      conversationId,
      activeMemberIds,
      'conversation:updated',
      {
        id: conversationId,
        conversationId,
        type: conversation.type,
        lastMessage: {
          id: message.id,
          body: message.body,
          senderId: message.senderId,
          createdAt: message.createdAt.toISOString(),
        },
        lastBody: message.body,
        lastMessageAt: message.createdAt.toISOString(),
        updatedAt: message.createdAt.toISOString(),
      },
    );

    const recipients = activeMemberIds.filter((id) => id !== userId);
    if (recipients.length > 0) {
      const senderName = message.sender?.username ?? '有人';
      const title =
        conversation.type === 'group'
          ? `${senderName} 在「${conversation.name ?? '群聊'}」发来消息`
          : `${senderName} 发来一条消息`;
      await this.notifications.notify(
        recipients.map((recipientId) => ({
          userId: recipientId,
          type: 'chat.message',
          title,
          body: text.slice(0, 80),
          link: `/messages?id=${conversationId}`,
          targetKey: conversationId,
        })),
      );
    }

    return message;
  }

  async markRead(conversationId: string, userId: string) {
    const conv = await this.ensureMember(conversationId, userId);
    await this.applyMarkRead(conversationId, userId, conv);
    this.realtime?.emitToUser(userId, 'conversation:updated', {
      id: conversationId,
      conversationId,
      unreadCount: 0,
      unread: 0,
    });
    return { ok: true };
  }

  async addMembers(conversationId: string, actorId: string, userIds: string[]) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, type: true, name: true, ownerId: true },
    });
    if (!conv) throw new NotFoundException('会话不存在');
    if (conv.type !== 'group') {
      throw new BadRequestException('仅群聊支持添加成员');
    }
    if (conv.ownerId !== actorId) {
      throw new ForbiddenException('仅群主可添加成员');
    }

    const uniqueIds = Array.from(new Set(userIds ?? []));
    if (uniqueIds.length === 0) {
      throw new BadRequestException('请至少选择一名用户');
    }
    const activeUsers = await this.prisma.user.findMany({
      where: { id: { in: uniqueIds }, status: 'active' },
      select: { id: true, username: true },
    });
    if (activeUsers.length !== uniqueIds.length) {
      throw new NotFoundException('存在不存在或已停用的用户');
    }

    await this.prisma.conversationMember.createMany({
      data: uniqueIds.map((id) => ({
        conversationId,
        userId: id,
        role: 'member' as const,
      })),
      skipDuplicates: true,
    });

    await this.audit.write(
      actorId,
      'conversation.member.add',
      'conversation',
      conversationId,
      `向群聊「${conv.name ?? ''}」添加成员：${activeUsers.map((u) => u.username).join('、')}`,
    );

    const updated = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      include: conversationInclude,
    });
    const myMember = updated.members.find((m) => m.userId === actorId);
    const unread = await this.prisma.message.count({
      where: {
        conversationId,
        senderId: { not: actorId },
        ...(myMember?.lastReadAt
          ? { createdAt: { gt: myMember.lastReadAt } }
          : {}),
      },
    });
    const summary = this.toSummary(updated, actorId, unread);
    this.realtime?.emitToConversation(
      conversationId,
      updated.members.map((m) => m.userId),
      'conversation:updated',
      {
        id: conversationId,
        conversationId,
        members: summary.members,
        updatedAt: summary.updatedAt,
      },
    );
    return summary;
  }

  async removeMember(
    conversationId: string,
    targetUserId: string,
    actorId: string,
  ) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, type: true, name: true, ownerId: true },
    });
    if (!conv) throw new NotFoundException('会话不存在');
    if (conv.type !== 'group') {
      throw new BadRequestException('仅群聊支持移除成员');
    }
    if (conv.ownerId !== actorId && targetUserId !== actorId) {
      throw new ForbiddenException('无权移除该成员');
    }
    if (targetUserId === conv.ownerId) {
      throw new BadRequestException('群主不能退出群聊');
    }

    const target = await this.prisma.conversationMember.findUnique({
      where: {
        conversationId_userId: { conversationId, userId: targetUserId },
      },
      include: { user: { select: { username: true } } },
    });
    if (!target) throw new NotFoundException('该用户不在群聊中');

    await this.prisma.conversationMember.delete({
      where: {
        conversationId_userId: { conversationId, userId: targetUserId },
      },
    });

    this.realtime?.leaveConversationRoom(targetUserId, conversationId);

    await this.audit.write(
      actorId,
      'conversation.member.remove',
      'conversation',
      conversationId,
      actorId === targetUserId
        ? `成员 ${target.user.username} 退出群聊「${conv.name ?? ''}」`
        : `从群聊「${conv.name ?? ''}」移除成员 ${target.user.username}`,
    );

    const remaining = await this.prisma.conversationMember.findMany({
      where: { conversationId },
      select: { userId: true },
    });
    this.realtime?.emitToConversation(
      conversationId,
      remaining.map((m) => m.userId),
      'conversation:updated',
      { id: conversationId, conversationId },
    );

    return { ok: true };
  }

  private async ensureMember(conversationId: string, userId: string) {
    const membership = await this.prisma.conversationMember.findUnique({
      where: {
        conversationId_userId: { conversationId, userId },
      },
      include: {
        conversation: {
          select: {
            id: true,
            type: true,
            name: true,
            ownerId: true,
            lastMessageAt: true,
          },
        },
      },
    });
    if (!membership) {
      throw new ForbiddenException('无权查看这个会话');
    }
    return membership.conversation;
  }

  private async applyMarkRead(
    conversationId: string,
    userId: string,
    conv: { type: 'direct' | 'group'; lastMessageAt: Date },
  ) {
    const readTimestamp = new Date(
      Math.max(Date.now(), conv.lastMessageAt.getTime()),
    );
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { lastReadAt: readTimestamp },
    });
    await this.prisma.notification.updateMany({
      where: {
        userId,
        type: 'chat.message',
        targetKey: conversationId,
        readAt: null,
      },
      data: { readAt: readTimestamp },
    });
    if (conv.type === 'direct') {
      await this.prisma.message.updateMany({
        where: { conversationId, senderId: { not: userId }, readAt: null },
        data: { readAt: readTimestamp },
      });
    }
  }

  private toSummary(
    row: ConversationWithRelations,
    userId: string,
    unread: number,
  ) {
    const members = row.members.map((m) => ({
      id: m.user.id,
      username: m.user.username,
      email: m.user.email,
      role: m.role,
    }));

    let other: { id: string; username: string };
    if (row.type === 'direct') {
      const peerMember = row.members.find((m) => m.user.id !== userId);
      if (peerMember) {
        other = { id: peerMember.user.id, username: peerMember.user.username };
      } else if (row.userLow && row.userHigh) {
        other = row.userLow.id === userId ? row.userHigh : row.userLow;
      } else {
        other = { id: row.id, username: '私聊' };
      }
    } else {
      other = { id: row.id, username: row.name ?? '群聊' };
    }

    const last = row.messages[0] ?? null;
    const lastMessageAt = (last?.createdAt ?? row.lastMessageAt).toISOString();
    const updatedAt = (
      last?.createdAt ??
      row.updatedAt ??
      row.lastMessageAt
    ).toISOString();

    return {
      id: row.id,
      type: row.type,
      name: row.name,
      ownerId: row.ownerId,
      members,
      lastMessage: last
        ? {
            id: last.id,
            body: last.body,
            senderId: last.senderId,
            createdAt: last.createdAt.toISOString(),
          }
        : null,
      unreadCount: unread,
      updatedAt,
      other,
      lastBody: last?.body ?? '',
      lastMessageAt,
      unread,
    };
  }
}
