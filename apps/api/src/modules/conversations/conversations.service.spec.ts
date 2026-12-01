import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ConversationsService } from './conversations.service';

describe('ConversationsService', () => {
  let service: ConversationsService;
  let conversationFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let conversationUpsertMock: jest.Mock<Promise<unknown>, [unknown]>;
  let conversationFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let conversationFindUniqueOrThrowMock: jest.Mock<Promise<unknown>, [unknown]>;
  let conversationCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let conversationUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberCreateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let memberUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let messageCountMock: jest.Mock<Promise<number>, [unknown]>;
  let messageUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let messageFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let messageCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let notifyMock: jest.Mock<Promise<void>, [unknown[]]>;
  let auditWriteMock: jest.Mock<Promise<unknown>, unknown[]>;
  let emitToUserMock: jest.Mock<void, [string, string, unknown]>;
  let emitToConversationMock: jest.Mock<
    void,
    [string, string[], string, unknown]
  >;
  let leaveConversationRoomMock: jest.Mock<void, [string, string]>;

  beforeEach(async () => {
    conversationFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    conversationUpsertMock = jest.fn<Promise<unknown>, [unknown]>();
    conversationFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    conversationFindUniqueOrThrowMock = jest.fn<Promise<unknown>, [unknown]>();
    conversationCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    conversationUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    memberCreateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    memberFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    memberFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    memberUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    memberDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    messageCountMock = jest.fn<Promise<number>, [unknown]>();
    messageUpdateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    messageFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    messageCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationUpdateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    userFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    userFindUniqueMock = jest
      .fn<Promise<unknown>, [unknown]>()
      .mockResolvedValue({ id: 'u-1', status: 'active' });
    userFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    notifyMock = jest.fn<Promise<void>, [unknown[]]>();
    auditWriteMock = jest.fn<Promise<unknown>, unknown[]>();
    emitToUserMock = jest.fn<void, [string, string, unknown]>();
    emitToConversationMock = jest.fn<
      void,
      [string, string[], string, unknown]
    >();
    leaveConversationRoomMock = jest.fn<void, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ConversationsService,
        {
          provide: PrismaService,
          useValue: {
            conversation: {
              findMany: conversationFindManyMock,
              upsert: conversationUpsertMock,
              findUnique: conversationFindUniqueMock,
              findUniqueOrThrow: conversationFindUniqueOrThrowMock,
              create: conversationCreateMock,
              update: conversationUpdateMock,
            },
            conversationMember: {
              createMany: memberCreateManyMock,
              findUnique: memberFindUniqueMock,
              findMany: memberFindManyMock,
              update: memberUpdateMock,
              delete: memberDeleteMock,
            },
            message: {
              count: messageCountMock,
              updateMany: messageUpdateManyMock,
              findMany: messageFindManyMock,
              create: messageCreateMock,
            },
            notification: {
              updateMany: notificationUpdateManyMock,
            },
            user: {
              findFirst: userFindFirstMock,
              findUnique: userFindUniqueMock,
              findMany: userFindManyMock,
            },
          },
        },
        {
          provide: NotificationsService,
          useValue: { notify: notifyMock },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
        {
          provide: RealtimeService,
          useValue: {
            emitToUser: emitToUserMock,
            emitToConversation: emitToConversationMock,
            leaveConversationRoom: leaveConversationRoomMock,
          },
        },
      ],
    }).compile();

    service = moduleRef.get(ConversationsService);
  });

  describe('list', () => {
    it('returns [] without querying messages when user has no conversations', async () => {
      conversationFindManyMock.mockResolvedValue([]);

      await expect(service.list('u-1')).resolves.toEqual([]);
      expect(conversationFindManyMock).toHaveBeenCalledWith({
        where: { members: { some: { userId: 'u-1' } } },
        include: expect.any(Object) as unknown,
      });
      expect(messageFindManyMock).not.toHaveBeenCalled();
    });

    it('resolves direct & group conversations, per-member unread counts, and sorts descending by lastMessageAt', async () => {
      const readAt = new Date('2026-01-02T10:00:00.000Z');
      conversationFindManyMock.mockResolvedValue([
        {
          id: 'c-direct-older',
          type: 'direct',
          name: null,
          ownerId: null,
          userLow: { id: 'u-1', username: 'alice' },
          userHigh: { id: 'u-2', username: 'bob' },
          members: [
            {
              userId: 'u-1',
              role: 'member',
              lastReadAt: null,
              user: { id: 'u-1', username: 'alice', email: 'alice@lab.local' },
            },
            {
              userId: 'u-2',
              role: 'member',
              lastReadAt: null,
              user: { id: 'u-2', username: 'bob', email: 'bob@lab.local' },
            },
          ],
          messages: [],
          lastMessageAt: new Date('2026-01-01T10:00:00.000Z'),
        },
        {
          id: 'c-group-newer',
          type: 'group',
          name: '课题讨论组',
          ownerId: 'u-0',
          userLow: null,
          userHigh: null,
          members: [
            {
              userId: 'u-0',
              role: 'owner',
              lastReadAt: readAt,
              user: { id: 'u-0', username: 'zoe', email: 'zoe@lab.local' },
            },
            {
              userId: 'u-1',
              role: 'member',
              lastReadAt: readAt,
              user: { id: 'u-1', username: 'alice', email: 'alice@lab.local' },
            },
          ],
          messages: [
            {
              id: 'm-latest',
              body: '最新群消息',
              senderId: 'u-0',
              createdAt: new Date('2026-01-02T12:00:00.000Z'),
            },
          ],
          lastMessageAt: new Date('2026-01-01T08:00:00.000Z'),
        },
      ]);
      messageFindManyMock.mockResolvedValue([
        { conversationId: 'c-group-newer' },
        { conversationId: 'c-group-newer' },
      ]);

      const res = await service.list('u-1');

      expect(messageFindManyMock).toHaveBeenCalledWith({
        where: {
          senderId: { not: 'u-1' },
          OR: [
            { conversationId: 'c-direct-older' },
            { conversationId: 'c-group-newer', createdAt: { gt: readAt } },
          ],
        },
        select: { conversationId: true },
      });
      expect(res).toEqual([
        {
          id: 'c-group-newer',
          type: 'group',
          name: '课题讨论组',
          ownerId: 'u-0',
          members: [
            {
              id: 'u-0',
              username: 'zoe',
              email: 'zoe@lab.local',
              role: 'owner',
            },
            {
              id: 'u-1',
              username: 'alice',
              email: 'alice@lab.local',
              role: 'member',
            },
          ],
          lastMessage: {
            id: 'm-latest',
            body: '最新群消息',
            senderId: 'u-0',
            createdAt: '2026-01-02T12:00:00.000Z',
          },
          unreadCount: 2,
          updatedAt: '2026-01-02T12:00:00.000Z',
          other: { id: 'c-group-newer', username: '课题讨论组' },
          lastBody: '最新群消息',
          lastMessageAt: '2026-01-02T12:00:00.000Z',
          unread: 2,
        },
        {
          id: 'c-direct-older',
          type: 'direct',
          name: null,
          ownerId: null,
          members: [
            {
              id: 'u-1',
              username: 'alice',
              email: 'alice@lab.local',
              role: 'member',
            },
            {
              id: 'u-2',
              username: 'bob',
              email: 'bob@lab.local',
              role: 'member',
            },
          ],
          lastMessage: null,
          unreadCount: 0,
          updatedAt: '2026-01-01T10:00:00.000Z',
          other: { id: 'u-2', username: 'bob' },
          lastBody: '',
          lastMessageAt: '2026-01-01T10:00:00.000Z',
          unread: 0,
        },
      ]);
    });
  });

  describe('open', () => {
    it('rejects opening conversation with self without querying DB', async () => {
      await expect(service.open('u-1', 'u-1')).rejects.toThrow(
        new BadRequestException('不能给自己发消息'),
      );
      expect(userFindFirstMock).not.toHaveBeenCalled();
      expect(conversationUpsertMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when target user is missing or disabled', async () => {
      userFindFirstMock.mockResolvedValue(null);

      await expect(service.open('u-1', 'u-disabled')).rejects.toThrow(
        new NotFoundException('用户不存在或已停用'),
      );
      expect(userFindFirstMock).toHaveBeenCalledWith({
        where: { id: 'u-disabled', status: 'active' },
        select: { id: true, username: true },
      });
      expect(conversationUpsertMock).not.toHaveBeenCalled();
    });

    it('canonicalizes userLowId < userHighId, ensures memberships, and counts unread', async () => {
      userFindFirstMock.mockResolvedValue({ id: 'u-2', username: 'bob' });
      conversationUpsertMock.mockResolvedValue({ id: 'c-1' });
      memberCreateManyMock.mockResolvedValue({ count: 2 });
      conversationFindUniqueOrThrowMock.mockResolvedValue({
        id: 'c-1',
        type: 'direct',
        name: null,
        ownerId: null,
        userLow: { id: 'u-1', username: 'alice' },
        userHigh: { id: 'u-2', username: 'bob' },
        members: [
          {
            userId: 'u-1',
            role: 'member',
            lastReadAt: null,
            user: { id: 'u-1', username: 'alice', email: 'alice@lab.local' },
          },
          {
            userId: 'u-2',
            role: 'member',
            lastReadAt: null,
            user: { id: 'u-2', username: 'bob', email: 'bob@lab.local' },
          },
        ],
        messages: [],
        lastMessageAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      messageCountMock.mockResolvedValue(2);

      const summary = await service.open('u-1', 'u-2');

      expect(conversationUpsertMock).toHaveBeenCalledWith({
        where: {
          userLowId_userHighId: { userLowId: 'u-1', userHighId: 'u-2' },
        },
        create: { type: 'direct', userLowId: 'u-1', userHighId: 'u-2' },
        update: {},
        select: { id: true },
      });
      expect(memberCreateManyMock).toHaveBeenCalledWith({
        data: [
          { conversationId: 'c-1', userId: 'u-1', role: 'member' },
          { conversationId: 'c-1', userId: 'u-2', role: 'member' },
        ],
        skipDuplicates: true,
      });
      expect(messageCountMock).toHaveBeenCalledWith({
        where: {
          conversationId: 'c-1',
          senderId: { not: 'u-1' },
        },
      });
      expect(summary.id).toBe('c-1');
      expect(summary.type).toBe('direct');
      expect(summary.other).toEqual({ id: 'u-2', username: 'bob' });
      expect(summary.unreadCount).toBe(2);
      expect(summary.unread).toBe(2);
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('canonicalizes userLowId < userHighId when callerId > otherId and respects lastReadAt', async () => {
      const readAt = new Date('2026-01-03T08:00:00.000Z');
      userFindFirstMock.mockResolvedValue({ id: 'u-2', username: 'bob' });
      conversationUpsertMock.mockResolvedValue({ id: 'c-2' });
      memberCreateManyMock.mockResolvedValue({ count: 0 });
      conversationFindUniqueOrThrowMock.mockResolvedValue({
        id: 'c-2',
        type: 'direct',
        name: null,
        ownerId: null,
        userLow: { id: 'u-2', username: 'bob' },
        userHigh: { id: 'u-9', username: 'zack' },
        members: [
          {
            userId: 'u-2',
            role: 'member',
            lastReadAt: null,
            user: { id: 'u-2', username: 'bob', email: 'bob@lab.local' },
          },
          {
            userId: 'u-9',
            role: 'member',
            lastReadAt: readAt,
            user: { id: 'u-9', username: 'zack', email: 'zack@lab.local' },
          },
        ],
        messages: [
          {
            id: 'm-1',
            body: '早安',
            senderId: 'u-2',
            createdAt: new Date('2026-01-03T09:00:00.000Z'),
          },
        ],
        lastMessageAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      messageCountMock.mockResolvedValue(1);

      const summary = await service.open('u-9', 'u-2');

      expect(conversationUpsertMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userLowId_userHighId: { userLowId: 'u-2', userHighId: 'u-9' },
          },
          create: { type: 'direct', userLowId: 'u-2', userHighId: 'u-9' },
        }),
      );
      expect(messageCountMock).toHaveBeenCalledWith({
        where: {
          conversationId: 'c-2',
          senderId: { not: 'u-9' },
          createdAt: { gt: readAt },
        },
      });
      expect(summary.other).toEqual({ id: 'u-2', username: 'bob' });
      expect(summary.lastBody).toBe('早安');
      expect(summary.unreadCount).toBe(1);
    });
  });

  describe('createGroup', () => {
    it('rejects blank name, empty memberIds, and missing/disabled members', async () => {
      await expect(
        service.createGroup('u-1', { name: '   ', memberIds: ['u-2'] }),
      ).rejects.toThrow(new BadRequestException('请填写群聊名称'));

      await expect(
        service.createGroup('u-1', { name: '研发群', memberIds: [] }),
      ).rejects.toThrow(new BadRequestException('请至少选择一名群成员'));

      userFindManyMock.mockResolvedValueOnce([{ id: 'u-2' }]);
      await expect(
        service.createGroup('u-1', {
          name: '研发群',
          memberIds: ['u-2', 'u-missing'],
        }),
      ).rejects.toThrow(new NotFoundException('存在不存在或已停用的成员'));
    });

    it('creates group with creator as owner, deduplicates members, writes audit, and broadcasts conversation:updated', async () => {
      const createdAt = new Date('2026-02-01T10:00:00.000Z');
      userFindManyMock.mockResolvedValue([{ id: 'u-1' }, { id: 'u-2' }]);
      conversationCreateMock.mockResolvedValue({
        id: 'g-1',
        type: 'group',
        name: '周会讨论',
        ownerId: 'u-1',
        userLow: null,
        userHigh: null,
        members: [
          {
            userId: 'u-1',
            role: 'owner',
            lastReadAt: createdAt,
            user: { id: 'u-1', username: 'alice', email: 'alice@lab.local' },
          },
          {
            userId: 'u-2',
            role: 'member',
            lastReadAt: null,
            user: { id: 'u-2', username: 'bob', email: 'bob@lab.local' },
          },
        ],
        messages: [],
        lastMessageAt: createdAt,
        updatedAt: createdAt,
      });
      auditWriteMock.mockResolvedValue({});

      const summary = await service.createGroup('u-1', {
        name: '  周会讨论  ',
        memberIds: ['u-2', 'u-1', 'u-2'],
      });

      expect(conversationCreateMock).toHaveBeenCalledWith({
        data: {
          type: 'group',
          name: '周会讨论',
          ownerId: 'u-1',
          members: {
            create: [
              {
                userId: 'u-1',
                role: 'owner',
                lastReadAt: expect.any(Date) as unknown,
              },
              { userId: 'u-2', role: 'member', lastReadAt: null },
            ],
          },
        },
        include: expect.any(Object) as unknown,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'conversation.group.create',
        'conversation',
        'g-1',
        '创建群聊「周会讨论」（2 人）',
      );
      expect(emitToConversationMock).toHaveBeenCalledWith(
        'g-1',
        ['u-1', 'u-2'],
        'conversation:updated',
        expect.objectContaining({
          id: 'g-1',
          conversationId: 'g-1',
          type: 'group',
          name: '周会讨论',
          ownerId: 'u-1',
        }),
      );
      expect(summary).toMatchObject({
        id: 'g-1',
        type: 'group',
        name: '周会讨论',
        ownerId: 'u-1',
        unreadCount: 0,
      });
    });
  });

  describe('messages', () => {
    it('throws ForbiddenException when caller is not a member', async () => {
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.messages('c-missing', 'u-1')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );

      expect(memberUpdateMock).not.toHaveBeenCalled();
      expect(messageUpdateManyMock).not.toHaveBeenCalled();
      expect(notificationUpdateManyMock).not.toHaveBeenCalled();
      expect(messageFindManyMock).not.toHaveBeenCalled();
    });

    it('marks read for direct chat (including message.readAt) and returns latest 100 ascending', async () => {
      memberFindUniqueMock.mockResolvedValue({
        conversation: {
          id: 'c-1',
          type: 'direct',
          name: null,
          ownerId: null,
          lastMessageAt: new Date('2026-01-01T00:02:00.000Z'),
        },
      });
      memberUpdateMock.mockResolvedValue({});
      notificationUpdateManyMock.mockResolvedValue({ count: 1 });
      messageUpdateManyMock.mockResolvedValue({ count: 1 });

      const newer = {
        id: 'm-2',
        conversationId: 'c-1',
        senderId: 'u-2',
        sender: { id: 'u-2', username: 'bob' },
        body: '第二条',
        readAt: null,
        createdAt: new Date('2026-01-01T00:02:00.000Z'),
      };
      const older = {
        id: 'm-1',
        conversationId: 'c-1',
        senderId: 'u-1',
        sender: { id: 'u-1', username: 'alice' },
        body: '第一条',
        readAt: new Date('2026-01-01T00:01:30.000Z'),
        createdAt: new Date('2026-01-01T00:01:00.000Z'),
      };
      messageFindManyMock.mockResolvedValue([newer, older]);

      const result = await service.messages('c-1', 'u-1');

      expect(memberUpdateMock).toHaveBeenCalledWith({
        where: {
          conversationId_userId: { conversationId: 'c-1', userId: 'u-1' },
        },
        data: { lastReadAt: expect.any(Date) as unknown },
      });
      expect(notificationUpdateManyMock).toHaveBeenCalledWith({
        where: {
          userId: 'u-1',
          type: 'chat.message',
          targetKey: 'c-1',
          readAt: null,
        },
        data: { readAt: expect.any(Date) as unknown },
      });
      expect(messageUpdateManyMock).toHaveBeenCalledWith({
        where: {
          conversationId: 'c-1',
          senderId: { not: 'u-1' },
          readAt: null,
        },
        data: { readAt: expect.any(Date) as unknown },
      });
      expect(result).toEqual([older, newer]);
    });

    it('updates only per-member lastReadAt (not message.readAt) for group chat', async () => {
      memberFindUniqueMock.mockResolvedValue({
        conversation: {
          id: 'g-1',
          type: 'group',
          name: '群聊',
          ownerId: 'u-0',
          lastMessageAt: new Date('2026-01-01T00:02:00.000Z'),
        },
      });
      memberUpdateMock.mockResolvedValue({});
      notificationUpdateManyMock.mockResolvedValue({ count: 0 });
      messageFindManyMock.mockResolvedValue([]);

      await service.messages('g-1', 'u-1');

      expect(memberUpdateMock).toHaveBeenCalled();
      expect(messageUpdateManyMock).not.toHaveBeenCalled();
    });
  });

  describe('send', () => {
    it('throws ForbiddenException when caller is not a member', async () => {
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.send('c-missing', 'u-1', 'hello')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );
      expect(messageCreateMock).not.toHaveBeenCalled();
      expect(emitToConversationMock).not.toHaveBeenCalled();
    });

    it('rejects empty, whitespace-only, and >2000 char bodies with BadRequestException', async () => {
      memberFindUniqueMock.mockResolvedValue({
        conversation: {
          id: 'c-1',
          type: 'direct',
          name: null,
          ownerId: null,
          lastMessageAt: new Date(),
        },
      });

      await expect(service.send('c-1', 'u-1', '   \n\t  ')).rejects.toThrow(
        new BadRequestException('请填写消息内容'),
      );
      await expect(service.send('c-1', 'u-1', '')).rejects.toThrow(
        new BadRequestException('请填写消息内容'),
      );
      await expect(
        service.send('c-1', 'u-1', 'a'.repeat(2001)),
      ).rejects.toThrow(new BadRequestException('消息内容不能超过 2000 字'));
      expect(messageCreateMock).not.toHaveBeenCalled();
    });

    it('persists trimmed message, updates timestamps, broadcasts WS events, and notifies recipients', async () => {
      memberFindUniqueMock.mockResolvedValue({
        conversation: {
          id: 'g-1',
          type: 'group',
          name: '实验组',
          ownerId: 'u-1',
          lastMessageAt: new Date('2026-01-05T09:00:00.000Z'),
        },
      });
      const longText = 'x'.repeat(95);
      const createdAt = new Date('2026-01-05T10:00:00.000Z');
      const createdMsg = {
        id: 'm-1',
        conversationId: 'g-1',
        senderId: 'u-1',
        sender: { id: 'u-1', username: 'alice' },
        body: longText,
        readAt: null,
        createdAt,
      };
      messageCreateMock.mockResolvedValue(createdMsg);
      conversationUpdateMock.mockResolvedValue({});
      memberUpdateMock.mockResolvedValue({});
      memberFindManyMock.mockResolvedValue([
        { userId: 'u-1' },
        { userId: 'u-2' },
        { userId: 'u-3' },
      ]);
      notifyMock.mockResolvedValue(undefined);

      const res = await service.send('g-1', 'u-1', `  ${longText}  `);

      expect(res).toEqual(createdMsg);
      expect(conversationUpdateMock).toHaveBeenCalledWith({
        where: { id: 'g-1' },
        data: { lastMessageAt: createdAt },
      });
      expect(memberUpdateMock).toHaveBeenCalledWith({
        where: {
          conversationId_userId: { conversationId: 'g-1', userId: 'u-1' },
        },
        data: { lastReadAt: createdAt },
      });
      const messagePayload = {
        id: 'm-1',
        conversationId: 'g-1',
        senderId: 'u-1',
        sender: { id: 'u-1', username: 'alice' },
        body: longText,
        readAt: null,
        createdAt: '2026-01-05T10:00:00.000Z',
      };
      expect(emitToUserMock).toHaveBeenCalledWith(
        'u-1',
        'message:new',
        messagePayload,
      );
      expect(emitToUserMock).toHaveBeenCalledWith(
        'u-2',
        'message:new',
        messagePayload,
      );
      expect(emitToUserMock).toHaveBeenCalledWith(
        'u-3',
        'message:new',
        messagePayload,
      );
      expect(emitToConversationMock).not.toHaveBeenCalledWith(
        'g-1',
        expect.anything(),
        'message:new',
        expect.anything(),
      );
      expect(emitToConversationMock).toHaveBeenCalledWith(
        'g-1',
        ['u-1', 'u-2', 'u-3'],
        'conversation:updated',
        expect.objectContaining({
          id: 'g-1',
          conversationId: 'g-1',
          type: 'group',
          lastBody: longText,
        }),
      );
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-2',
          type: 'chat.message',
          title: 'alice 在「实验组」发来消息',
          body: 'x'.repeat(80),
          link: '/messages?id=g-1',
          targetKey: 'g-1',
        },
        {
          userId: 'u-3',
          type: 'chat.message',
          title: 'alice 在「实验组」发来消息',
          body: 'x'.repeat(80),
          link: '/messages?id=g-1',
          targetKey: 'g-1',
        },
      ]);
    });

    it('uses direct message title and falls back to "有人" when sender is missing', async () => {
      memberFindUniqueMock.mockResolvedValue({
        conversation: {
          id: 'c-2',
          type: 'direct',
          name: null,
          ownerId: null,
          lastMessageAt: new Date('2026-01-05T10:00:00.000Z'),
        },
      });
      messageCreateMock.mockResolvedValue({
        id: 'm-2',
        conversationId: 'c-2',
        senderId: 'u-2',
        sender: null,
        body: '收到',
        readAt: null,
        createdAt: new Date('2026-01-05T11:00:00.000Z'),
      });
      conversationUpdateMock.mockResolvedValue({});
      memberUpdateMock.mockResolvedValue({});
      memberFindManyMock.mockResolvedValue([
        { userId: 'u-1' },
        { userId: 'u-2' },
      ]);
      notifyMock.mockResolvedValue(undefined);

      await service.send('c-2', 'u-2', '收到');

      expect(emitToUserMock).toHaveBeenCalledWith(
        'u-1',
        'message:new',
        expect.objectContaining({ id: 'm-2', body: '收到' }),
      );
      expect(emitToUserMock).toHaveBeenCalledWith(
        'u-2',
        'message:new',
        expect.objectContaining({ id: 'm-2', body: '收到' }),
      );
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-1',
          type: 'chat.message',
          title: '有人 发来一条消息',
          body: '收到',
          link: '/messages?id=c-2',
          targetKey: 'c-2',
        },
      ]);
    });

    it('rejects a disabled sender before persisting or emitting message:new', async () => {
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-off',
        status: 'disabled',
      });
      await expect(service.send('c-1', 'u-off', 'hello')).rejects.toThrow(
        new ForbiddenException('无权发送消息'),
      );
      expect(memberFindUniqueMock).not.toHaveBeenCalled();
      expect(messageCreateMock).not.toHaveBeenCalled();
      expect(emitToUserMock).not.toHaveBeenCalled();
      expect(emitToConversationMock).not.toHaveBeenCalled();
    });

    it('deduplicates active member user rooms and never emits message:new to the conv room', async () => {
      memberFindUniqueMock.mockResolvedValue({
        conversation: {
          id: 'g-1',
          type: 'group',
          name: '实验组',
          ownerId: 'u-1',
          lastMessageAt: new Date('2026-01-05T09:00:00.000Z'),
        },
      });
      messageCreateMock.mockResolvedValue({
        id: 'm-3',
        conversationId: 'g-1',
        senderId: 'u-1',
        sender: { id: 'u-1', username: 'alice' },
        body: 'hi',
        readAt: null,
        createdAt: new Date('2026-01-05T12:00:00.000Z'),
      });
      conversationUpdateMock.mockResolvedValue({});
      memberUpdateMock.mockResolvedValue({});
      memberFindManyMock.mockResolvedValue([
        { userId: 'u-1' },
        { userId: 'u-2' },
        { userId: 'u-1' },
        { userId: '' },
      ]);
      notifyMock.mockResolvedValue(undefined);

      await service.send('g-1', 'u-1', 'hi');

      const newCalls = emitToUserMock.mock.calls.filter(
        (call) => call[1] === 'message:new',
      );
      expect(newCalls.map((call) => call[0])).toEqual(['u-1', 'u-2']);
      expect(emitToConversationMock).not.toHaveBeenCalledWith(
        'g-1',
        expect.anything(),
        'message:new',
        expect.anything(),
      );
      expect(memberFindManyMock).toHaveBeenCalledWith({
        where: { conversationId: 'g-1', user: { status: 'active' } },
        select: { userId: true },
      });
    });
  });

  describe('markRead', () => {
    it('throws ForbiddenException for non-members and marks read + emits conversation:updated for members', async () => {
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.markRead('g-1', 'u-out')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );

      memberFindUniqueMock.mockResolvedValueOnce({
        conversation: {
          id: 'g-1',
          type: 'group',
          name: '群聊',
          ownerId: 'u-1',
          lastMessageAt: new Date('2026-01-05T10:00:00.000Z'),
        },
      });
      memberUpdateMock.mockResolvedValue({});
      notificationUpdateManyMock.mockResolvedValue({ count: 1 });

      await expect(service.markRead('g-1', 'u-2')).resolves.toEqual({
        ok: true,
      });
      expect(emitToUserMock).toHaveBeenCalledWith(
        'u-2',
        'conversation:updated',
        {
          id: 'g-1',
          conversationId: 'g-1',
          unreadCount: 0,
          unread: 0,
        },
      );
    });
  });

  describe('addMembers', () => {
    it('enforces existence, group type, owner-only RBAC, non-empty list, and active users', async () => {
      conversationFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.addMembers('g-x', 'u-1', ['u-2'])).rejects.toThrow(
        new NotFoundException('会话不存在'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'c-1',
        type: 'direct',
        name: null,
        ownerId: null,
      });
      await expect(service.addMembers('c-1', 'u-1', ['u-2'])).rejects.toThrow(
        new BadRequestException('仅群聊支持添加成员'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'g-1',
        type: 'group',
        name: '群聊',
        ownerId: 'u-owner',
      });
      await expect(
        service.addMembers('g-1', 'u-member', ['u-3']),
      ).rejects.toThrow(new ForbiddenException('仅群主可添加成员'));

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'g-1',
        type: 'group',
        name: '群聊',
        ownerId: 'u-owner',
      });
      await expect(service.addMembers('g-1', 'u-owner', [])).rejects.toThrow(
        new BadRequestException('请至少选择一名用户'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'g-1',
        type: 'group',
        name: '群聊',
        ownerId: 'u-owner',
      });
      userFindManyMock.mockResolvedValueOnce([]);
      await expect(
        service.addMembers('g-1', 'u-owner', ['u-disabled']),
      ).rejects.toThrow(new NotFoundException('存在不存在或已停用的用户'));
    });

    it('adds active users, audits, broadcasts conversation:updated, and returns updated summary', async () => {
      const now = new Date('2026-02-01T10:00:00.000Z');
      conversationFindUniqueMock.mockResolvedValue({
        id: 'g-1',
        type: 'group',
        name: '研发组',
        ownerId: 'u-1',
      });
      userFindManyMock.mockResolvedValue([{ id: 'u-3', username: 'carol' }]);
      memberCreateManyMock.mockResolvedValue({ count: 1 });
      auditWriteMock.mockResolvedValue({});
      conversationFindUniqueOrThrowMock.mockResolvedValue({
        id: 'g-1',
        type: 'group',
        name: '研发组',
        ownerId: 'u-1',
        userLow: null,
        userHigh: null,
        members: [
          {
            userId: 'u-1',
            role: 'owner',
            lastReadAt: now,
            user: { id: 'u-1', username: 'alice', email: 'alice@lab.local' },
          },
          {
            userId: 'u-3',
            role: 'member',
            lastReadAt: null,
            user: { id: 'u-3', username: 'carol', email: 'carol@lab.local' },
          },
        ],
        messages: [],
        lastMessageAt: now,
      });
      messageCountMock.mockResolvedValue(0);

      const summary = await service.addMembers('g-1', 'u-1', ['u-3', 'u-3']);

      expect(memberCreateManyMock).toHaveBeenCalledWith({
        data: [{ conversationId: 'g-1', userId: 'u-3', role: 'member' }],
        skipDuplicates: true,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'conversation.member.add',
        'conversation',
        'g-1',
        '向群聊「研发组」添加成员：carol',
      );
      expect(emitToConversationMock).toHaveBeenCalledWith(
        'g-1',
        ['u-1', 'u-3'],
        'conversation:updated',
        expect.objectContaining({ id: 'g-1', conversationId: 'g-1' }),
      );
      expect(summary.members.map((m) => m.id)).toEqual(['u-1', 'u-3']);
    });
  });

  describe('removeMember', () => {
    it('enforces group type, owner-or-self RBAC, owner protection, and target membership', async () => {
      conversationFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.removeMember('g-x', 'u-2', 'u-1')).rejects.toThrow(
        new NotFoundException('会话不存在'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'c-1',
        type: 'direct',
        name: null,
        ownerId: null,
      });
      await expect(service.removeMember('c-1', 'u-2', 'u-1')).rejects.toThrow(
        new BadRequestException('仅群聊支持移除成员'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'g-1',
        type: 'group',
        name: '群聊',
        ownerId: 'u-owner',
      });
      await expect(
        service.removeMember('g-1', 'u-other', 'u-member'),
      ).rejects.toThrow(new ForbiddenException('无权移除该成员'));

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'g-1',
        type: 'group',
        name: '群聊',
        ownerId: 'u-owner',
      });
      await expect(
        service.removeMember('g-1', 'u-owner', 'u-owner'),
      ).rejects.toThrow(new BadRequestException('群主不能退出群聊'));

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'g-1',
        type: 'group',
        name: '群聊',
        ownerId: 'u-owner',
      });
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.removeMember('g-1', 'u-ghost', 'u-owner'),
      ).rejects.toThrow(new NotFoundException('该用户不在群聊中'));
    });

    it('deletes member, immediately evicts their WS sockets from conv room, audits, and notifies remaining members only', async () => {
      conversationFindUniqueMock.mockResolvedValue({
        id: 'g-1',
        type: 'group',
        name: '研发组',
        ownerId: 'u-owner',
      });
      memberFindUniqueMock.mockResolvedValue({
        userId: 'u-kicked',
        user: { username: 'bob' },
      });
      memberDeleteMock.mockResolvedValue({});
      auditWriteMock.mockResolvedValue({});
      memberFindManyMock.mockResolvedValue([
        { userId: 'u-owner' },
        { userId: 'u-stay' },
      ]);

      await expect(
        service.removeMember('g-1', 'u-kicked', 'u-owner'),
      ).resolves.toEqual({ ok: true });

      expect(memberDeleteMock).toHaveBeenCalledWith({
        where: {
          conversationId_userId: { conversationId: 'g-1', userId: 'u-kicked' },
        },
      });
      expect(leaveConversationRoomMock).toHaveBeenCalledWith('u-kicked', 'g-1');
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-owner',
        'conversation.member.remove',
        'conversation',
        'g-1',
        '从群聊「研发组」移除成员 bob',
      );
      expect(emitToConversationMock).toHaveBeenCalledWith(
        'g-1',
        ['u-owner', 'u-stay'],
        'conversation:updated',
        { id: 'g-1', conversationId: 'g-1' },
      );
    });

    it('allows member self-leave and evicts their WS sockets from conv room', async () => {
      conversationFindUniqueMock.mockResolvedValue({
        id: 'g-1',
        type: 'group',
        name: '研发组',
        ownerId: 'u-owner',
      });
      memberFindUniqueMock.mockResolvedValue({
        userId: 'u-self',
        user: { username: 'carol' },
      });
      memberDeleteMock.mockResolvedValue({});
      auditWriteMock.mockResolvedValue({});
      memberFindManyMock.mockResolvedValue([{ userId: 'u-owner' }]);

      await expect(
        service.removeMember('g-1', 'u-self', 'u-self'),
      ).resolves.toEqual({ ok: true });

      expect(leaveConversationRoomMock).toHaveBeenCalledWith('u-self', 'g-1');
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-self',
        'conversation.member.remove',
        'conversation',
        'g-1',
        '成员 carol 退出群聊「研发组」',
      );
    });
  });
});
