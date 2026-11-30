import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ConversationsService } from './conversations.service';

describe('ConversationsService', () => {
  let service: ConversationsService;
  let conversationFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let conversationUpsertMock: jest.Mock<Promise<unknown>, [unknown]>;
  let conversationFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let conversationUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let messageGroupByMock: jest.Mock<
    Promise<{ conversationId: string; _count: number }[]>,
    [unknown]
  >;
  let messageCountMock: jest.Mock<Promise<number>, [unknown]>;
  let messageUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let messageFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let messageCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notifyMock: jest.Mock<Promise<void>, [unknown[]]>;

  beforeEach(async () => {
    conversationFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    conversationUpsertMock = jest.fn<Promise<unknown>, [unknown]>();
    conversationFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    conversationUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    messageGroupByMock = jest.fn<
      Promise<{ conversationId: string; _count: number }[]>,
      [unknown]
    >();
    messageCountMock = jest.fn<Promise<number>, [unknown]>();
    messageUpdateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    messageFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    messageCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationUpdateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    userFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    userFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    notifyMock = jest.fn<Promise<void>, [unknown[]]>();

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
              update: conversationUpdateMock,
            },
            message: {
              groupBy: messageGroupByMock,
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
            },
          },
        },
        {
          provide: NotificationsService,
          useValue: { notify: notifyMock },
        },
      ],
    }).compile();

    service = moduleRef.get(ConversationsService);
  });

  describe('list', () => {
    it('returns [] without calling message.groupBy when user has no conversations', async () => {
      conversationFindManyMock.mockResolvedValue([]);

      await expect(service.list('u-1')).resolves.toEqual([]);
      expect(conversationFindManyMock).toHaveBeenCalledWith({
        where: { OR: [{ userLowId: 'u-1' }, { userHighId: 'u-1' }] },
        include: {
          userLow: { select: { id: true, username: true } },
          userHigh: { select: { id: true, username: true } },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { body: true, createdAt: true },
          },
        },
      });
      expect(messageGroupByMock).not.toHaveBeenCalled();
    });

    it('resolves peer user, unread counts, empty-message fallback, and sorts descending by lastMessageAt', async () => {
      conversationFindManyMock.mockResolvedValue([
        {
          id: 'c-older',
          userLowId: 'u-1',
          userHighId: 'u-2',
          userLow: { id: 'u-1', username: 'alice' },
          userHigh: { id: 'u-2', username: 'bob' },
          messages: [],
          lastMessageAt: new Date('2026-01-01T10:00:00.000Z'),
        },
        {
          id: 'c-newer',
          userLowId: 'u-0',
          userHighId: 'u-1',
          userLow: { id: 'u-0', username: 'zoe' },
          userHigh: { id: 'u-1', username: 'alice' },
          messages: [
            {
              body: '最新消息',
              createdAt: new Date('2026-01-02T12:00:00.000Z'),
            },
          ],
          lastMessageAt: new Date('2026-01-01T08:00:00.000Z'),
        },
      ]);
      messageGroupByMock.mockResolvedValue([
        { conversationId: 'c-newer', _count: 3 },
      ]);

      const res = await service.list('u-1');

      expect(messageGroupByMock).toHaveBeenCalledWith({
        by: ['conversationId'],
        where: {
          conversationId: { in: ['c-older', 'c-newer'] },
          readAt: null,
          senderId: { not: 'u-1' },
        },
        _count: true,
      });
      expect(res).toEqual([
        {
          id: 'c-newer',
          other: { id: 'u-0', username: 'zoe' },
          lastBody: '最新消息',
          lastMessageAt: '2026-01-02T12:00:00.000Z',
          unread: 3,
        },
        {
          id: 'c-older',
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
      expect(notifyMock).not.toHaveBeenCalled();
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

    it('canonicalizes userLowId < userHighId when callerId < otherId and returns summary without notifying', async () => {
      userFindFirstMock.mockResolvedValue({ id: 'u-2', username: 'bob' });
      conversationUpsertMock.mockResolvedValue({
        id: 'c-1',
        userLow: { id: 'u-1', username: 'alice' },
        userHigh: { id: 'u-2', username: 'bob' },
        messages: [],
        lastMessageAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      messageCountMock.mockResolvedValue(2);

      const summary = await service.open('u-1', 'u-2');

      expect(conversationUpsertMock).toHaveBeenCalledWith({
        where: {
          userLowId_userHighId: { userLowId: 'u-1', userHighId: 'u-2' },
        },
        create: { userLowId: 'u-1', userHighId: 'u-2' },
        update: {},
        include: {
          userLow: { select: { id: true, username: true } },
          userHigh: { select: { id: true, username: true } },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { body: true, createdAt: true },
          },
        },
      });
      expect(messageCountMock).toHaveBeenCalledWith({
        where: {
          conversationId: 'c-1',
          readAt: null,
          senderId: { not: 'u-1' },
        },
      });
      expect(summary).toEqual({
        id: 'c-1',
        other: { id: 'u-2', username: 'bob' },
        lastBody: '',
        lastMessageAt: '2026-01-01T00:00:00.000Z',
        unread: 2,
      });
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('canonicalizes userLowId < userHighId when callerId > otherId', async () => {
      userFindFirstMock.mockResolvedValue({ id: 'u-2', username: 'bob' });
      conversationUpsertMock.mockResolvedValue({
        id: 'c-2',
        userLow: { id: 'u-2', username: 'bob' },
        userHigh: { id: 'u-9', username: 'zack' },
        messages: [
          {
            body: '早安',
            createdAt: new Date('2026-01-03T09:00:00.000Z'),
          },
        ],
        lastMessageAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      messageCountMock.mockResolvedValue(0);

      const summary = await service.open('u-9', 'u-2');

      expect(conversationUpsertMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userLowId_userHighId: { userLowId: 'u-2', userHighId: 'u-9' },
          },
          create: { userLowId: 'u-2', userHighId: 'u-9' },
          update: {},
        }),
      );
      expect(summary).toEqual({
        id: 'c-2',
        other: { id: 'u-2', username: 'bob' },
        lastBody: '早安',
        lastMessageAt: '2026-01-03T09:00:00.000Z',
        unread: 0,
      });
    });
  });

  describe('messages', () => {
    it('throws ForbiddenException when conversation is missing or caller is not a member', async () => {
      conversationFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.messages('c-missing', 'u-1')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'c-1',
        userLowId: 'u-2',
        userHighId: 'u-3',
      });
      await expect(service.messages('c-1', 'u-1')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );

      expect(messageUpdateManyMock).not.toHaveBeenCalled();
      expect(notificationUpdateManyMock).not.toHaveBeenCalled();
      expect(messageFindManyMock).not.toHaveBeenCalled();
    });

    it('marks incoming messages and chat notifications read, then returns latest 100 in ascending order', async () => {
      conversationFindUniqueMock.mockResolvedValue({
        id: 'c-1',
        userLowId: 'u-1',
        userHighId: 'u-2',
      });
      messageUpdateManyMock.mockResolvedValue({ count: 1 });
      notificationUpdateManyMock.mockResolvedValue({ count: 1 });
      const newer = {
        id: 'm-2',
        senderId: 'u-2',
        body: '第二条',
        readAt: null,
        createdAt: new Date('2026-01-01T00:02:00.000Z'),
      };
      const older = {
        id: 'm-1',
        senderId: 'u-1',
        body: '第一条',
        readAt: new Date('2026-01-01T00:01:30.000Z'),
        createdAt: new Date('2026-01-01T00:01:00.000Z'),
      };
      messageFindManyMock.mockResolvedValue([newer, older]);

      const result = await service.messages('c-1', 'u-1');

      expect(messageUpdateManyMock).toHaveBeenCalledWith({
        where: {
          conversationId: 'c-1',
          senderId: { not: 'u-1' },
          readAt: null,
        },
        data: { readAt: expect.any(Date) as unknown },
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
      expect(messageFindManyMock).toHaveBeenCalledWith({
        where: { conversationId: 'c-1' },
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
      expect(result).toEqual([older, newer]);
      expect(notifyMock).not.toHaveBeenCalled();
    });
  });

  describe('send', () => {
    it('throws ForbiddenException when conversation is missing or caller is not a member', async () => {
      conversationFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.send('c-missing', 'u-1', 'hello')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );

      conversationFindUniqueMock.mockResolvedValueOnce({
        id: 'c-1',
        userLowId: 'u-2',
        userHighId: 'u-3',
      });
      await expect(service.send('c-1', 'u-1', 'hello')).rejects.toThrow(
        new ForbiddenException('无权查看这个会话'),
      );

      expect(messageCreateMock).not.toHaveBeenCalled();
      expect(conversationUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('rejects empty or whitespace-only body with BadRequestException', async () => {
      conversationFindUniqueMock.mockResolvedValue({
        id: 'c-1',
        userLowId: 'u-1',
        userHighId: 'u-2',
      });

      await expect(service.send('c-1', 'u-1', '   \n\t  ')).rejects.toThrow(
        new BadRequestException('请填写消息内容'),
      );
      await expect(service.send('c-1', 'u-1', '')).rejects.toThrow(
        new BadRequestException('请填写消息内容'),
      );

      expect(messageCreateMock).not.toHaveBeenCalled();
      expect(conversationUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('trims body, updates lastMessageAt, and notifies userHigh when caller is userLow (with 80-char slice)', async () => {
      conversationFindUniqueMock.mockResolvedValue({
        id: 'c-1',
        userLowId: 'u-1',
        userHighId: 'u-2',
      });
      const longText = 'x'.repeat(95);
      const createdAt = new Date('2026-01-05T10:00:00.000Z');
      const createdMsg = {
        id: 'm-1',
        senderId: 'u-1',
        body: longText,
        readAt: null,
        createdAt,
      };
      messageCreateMock.mockResolvedValue(createdMsg);
      conversationUpdateMock.mockResolvedValue({});
      userFindUniqueMock.mockResolvedValue({ username: 'alice' });
      notifyMock.mockResolvedValue(undefined);

      const res = await service.send('c-1', 'u-1', `  ${longText}  `);

      expect(res).toEqual(createdMsg);
      expect(messageCreateMock).toHaveBeenCalledWith({
        data: { conversationId: 'c-1', senderId: 'u-1', body: longText },
        select: {
          id: true,
          senderId: true,
          body: true,
          readAt: true,
          createdAt: true,
        },
      });
      expect(conversationUpdateMock).toHaveBeenCalledWith({
        where: { id: 'c-1' },
        data: { lastMessageAt: createdAt },
      });
      expect(userFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        select: { username: true },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-2',
          type: 'chat.message',
          title: 'alice 发来一条消息',
          body: 'x'.repeat(80),
          link: '/messages?id=c-1',
          targetKey: 'c-1',
        },
      ]);
    });

    it('notifies userLow when caller is userHigh and falls back to "有人" when user lookup returns null', async () => {
      conversationFindUniqueMock.mockResolvedValue({
        id: 'c-2',
        userLowId: 'u-1',
        userHighId: 'u-2',
      });
      const createdMsg = {
        id: 'm-2',
        senderId: 'u-2',
        body: '收到',
        readAt: null,
        createdAt: new Date('2026-01-05T11:00:00.000Z'),
      };
      messageCreateMock.mockResolvedValue(createdMsg);
      conversationUpdateMock.mockResolvedValue({});
      userFindUniqueMock.mockResolvedValue(null);
      notifyMock.mockResolvedValue(undefined);

      await service.send('c-2', 'u-2', '收到');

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
  });
});
