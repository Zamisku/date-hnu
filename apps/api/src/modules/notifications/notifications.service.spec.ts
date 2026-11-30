import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import {
  NotificationsService,
  type NotifyInput,
} from './notifications.service';

const notificationSelect = {
  id: true,
  type: true,
  title: true,
  body: true,
  link: true,
  readAt: true,
  createdAt: true,
};

describe('NotificationsService', () => {
  let service: NotificationsService;
  let notificationFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let notificationCreateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationCountMock: jest.Mock<Promise<number>, [unknown]>;
  let notificationFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationFindUniqueOrThrowMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;

  beforeEach(async () => {
    notificationFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    notificationCreateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationCountMock = jest.fn<Promise<number>, [unknown]>();
    notificationFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationFindUniqueOrThrowMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationUpdateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    projectFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        NotificationsService,
        {
          provide: PrismaService,
          useValue: {
            notification: {
              findMany: notificationFindManyMock,
              createMany: notificationCreateManyMock,
              count: notificationCountMock,
              findUnique: notificationFindUniqueMock,
              findUniqueOrThrow: notificationFindUniqueOrThrowMock,
              update: notificationUpdateMock,
              updateMany: notificationUpdateManyMock,
            },
            project: {
              findMany: projectFindManyMock,
            },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(NotificationsService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('notify', () => {
    it('returns early without querying DB when items are empty or all lack userId', async () => {
      await service.notify([]);
      await service.notify([
        {
          userId: '',
          type: 'task.assigned',
          title: 'hello',
          targetKey: 't-1',
        },
      ]);

      expect(notificationFindManyMock).not.toHaveBeenCalled();
      expect(notificationCreateManyMock).not.toHaveBeenCalled();
    });

    it('deduplicates in-batch by (userId, type, targetKey) and against existing unread rows', async () => {
      const items: NotifyInput[] = [
        {
          userId: '',
          type: 'task.assigned',
          title: 'skip empty',
          targetKey: 't-0',
        },
        {
          userId: 'u-1',
          type: 'task.assigned',
          title: 'First',
          body: 'body 1',
          link: '/projects/p-1?task=t-1',
          targetKey: 't-1',
        },
        {
          userId: 'u-1',
          type: 'task.assigned',
          title: 'Duplicate same tuple',
          targetKey: 't-1',
        },
        {
          userId: 'u-2',
          type: 'task.assigned',
          title: 'Different user same target',
          targetKey: 't-1',
        },
        {
          userId: 'u-1',
          type: 'comment.mention',
          title: 'Different type same user+target',
          targetKey: 't-1',
        },
      ];

      notificationFindManyMock.mockResolvedValue([
        { userId: 'u-1', type: 'task.assigned', targetKey: 't-1' },
      ]);
      notificationCreateManyMock.mockResolvedValue({ count: 2 });

      await service.notify(items);

      expect(notificationFindManyMock).toHaveBeenCalledWith({
        where: {
          readAt: null,
          OR: [
            { userId: 'u-1', type: 'task.assigned', targetKey: 't-1' },
            { userId: 'u-2', type: 'task.assigned', targetKey: 't-1' },
            { userId: 'u-1', type: 'comment.mention', targetKey: 't-1' },
          ],
        },
        select: { userId: true, type: true, targetKey: true },
      });

      expect(notificationCreateManyMock).toHaveBeenCalledWith({
        data: [
          {
            userId: 'u-2',
            type: 'task.assigned',
            title: 'Different user same target',
            body: '',
            link: '',
            targetKey: 't-1',
          },
          {
            userId: 'u-1',
            type: 'comment.mention',
            title: 'Different type same user+target',
            body: '',
            link: '',
            targetKey: 't-1',
          },
        ],
      });
    });

    it('skips createMany when all items already exist unread in DB, and preserves explicit body/link', async () => {
      notificationFindManyMock.mockResolvedValueOnce([
        { userId: 'u-1', type: 'chat.message', targetKey: 'c-1' },
      ]);

      await service.notify([
        {
          userId: 'u-1',
          type: 'chat.message',
          title: 'msg',
          body: 'hi',
          link: '/messages?id=c-1',
          targetKey: 'c-1',
        },
      ]);

      expect(notificationCreateManyMock).not.toHaveBeenCalled();

      notificationFindManyMock.mockResolvedValueOnce([]);
      notificationCreateManyMock.mockResolvedValueOnce({ count: 1 });

      await service.notify([
        {
          userId: 'u-1',
          type: 'chat.message',
          title: 'msg',
          body: 'explicit body',
          link: '/messages?id=c-1',
          targetKey: 'c-1',
        },
      ]);

      expect(notificationCreateManyMock).toHaveBeenCalledWith({
        data: [
          {
            userId: 'u-1',
            type: 'chat.message',
            title: 'msg',
            body: 'explicit body',
            link: '/messages?id=c-1',
            targetKey: 'c-1',
          },
        ],
      });
    });
  });

  describe('ensureForProjects', () => {
    it('returns early when projectIds is empty', async () => {
      await service.ensureForProjects([]);

      expect(projectFindManyMock).not.toHaveBeenCalled();
      expect(notificationFindManyMock).not.toHaveBeenCalled();
      expect(notificationCreateManyMock).not.toHaveBeenCalled();
    });

    it('emits overdue.task, overdue.milestone, and overdue.project for every owner and ignores non-overdue items', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      projectFindManyMock.mockResolvedValue([
        {
          id: 'p-1',
          name: '核心平台',
          status: 'active',
          endDate: new Date('2026-06-14T00:00:00.000Z'),
          members: [{ userId: 'u-owner-1' }, { userId: 'u-owner-2' }],
          tasks: [
            {
              id: 't-overdue',
              title: '接口联调',
              status: 'doing',
              dueDate: new Date('2026-06-14T00:00:00.000Z'),
            },
            {
              id: 't-done',
              title: '已完成任务',
              status: 'done',
              dueDate: new Date('2026-06-10T00:00:00.000Z'),
            },
            {
              id: 't-closed',
              title: '已关闭任务',
              status: 'closed',
              dueDate: new Date('2026-06-10T00:00:00.000Z'),
            },
            {
              id: 't-today',
              title: '今天到期任务',
              status: 'todo',
              dueDate: new Date('2026-06-15T00:00:00.000Z'),
            },
          ],
          milestones: [
            {
              id: 'm-overdue-empty',
              name: 'M1',
              dueDate: new Date('2026-06-14T00:00:00.000Z'),
              tasks: [],
            },
            {
              id: 'm-complete',
              name: 'M2',
              dueDate: new Date('2026-06-10T00:00:00.000Z'),
              tasks: [{ status: 'done' }, { status: 'closed' }],
            },
          ],
        },
        {
          id: 'p-planning',
          name: '规划中项目',
          status: 'planning',
          endDate: new Date('2026-06-01T00:00:00.000Z'),
          members: [{ userId: 'u-owner-1' }],
          tasks: [],
          milestones: [],
        },
      ]);

      notificationFindManyMock.mockResolvedValue([
        { userId: 'u-owner-1', type: 'overdue.task', targetKey: 't-overdue' },
      ]);
      notificationCreateManyMock.mockResolvedValue({ count: 5 });

      await service.ensureForProjects(['p-1', 'p-planning']);

      expect(projectFindManyMock).toHaveBeenCalledWith({
        where: { id: { in: ['p-1', 'p-planning'] } },
        select: {
          id: true,
          name: true,
          status: true,
          endDate: true,
          members: {
            where: { projectRole: 'owner' },
            select: { userId: true },
          },
          milestones: {
            select: {
              id: true,
              name: true,
              dueDate: true,
              tasks: { select: { status: true } },
            },
          },
          tasks: {
            select: { id: true, title: true, status: true, dueDate: true },
          },
        },
      });

      expect(notificationCreateManyMock).toHaveBeenCalledWith({
        data: [
          {
            userId: 'u-owner-2',
            type: 'overdue.task',
            title: '任务已逾期：接口联调',
            body: '核心平台',
            link: '/projects/p-1?task=t-overdue',
            targetKey: 't-overdue',
          },
          {
            userId: 'u-owner-1',
            type: 'overdue.milestone',
            title: '里程碑已逾期：M1',
            body: '核心平台',
            link: '/projects/p-1',
            targetKey: 'm-overdue-empty',
          },
          {
            userId: 'u-owner-2',
            type: 'overdue.milestone',
            title: '里程碑已逾期：M1',
            body: '核心平台',
            link: '/projects/p-1',
            targetKey: 'm-overdue-empty',
          },
          {
            userId: 'u-owner-1',
            type: 'overdue.project',
            title: '项目已逾期：核心平台',
            body: '',
            link: '/projects/p-1',
            targetKey: 'p-1',
          },
          {
            userId: 'u-owner-2',
            type: 'overdue.project',
            title: '项目已逾期：核心平台',
            body: '',
            link: '/projects/p-1',
            targetKey: 'p-1',
          },
        ],
      });
    });

    it('treats paused project with past endDate as overdue, and emits nothing when project has no owners', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      projectFindManyMock.mockResolvedValueOnce([
        {
          id: 'p-paused',
          name: '暂停项目',
          status: 'paused',
          endDate: new Date('2026-06-14T00:00:00.000Z'),
          members: [{ userId: 'u-1' }],
          tasks: [],
          milestones: [],
        },
        {
          id: 'p-no-owner',
          name: '无负责人项目',
          status: 'active',
          endDate: new Date('2026-06-14T00:00:00.000Z'),
          members: [],
          tasks: [
            {
              id: 't-1',
              title: 'orphan',
              status: 'todo',
              dueDate: new Date('2026-06-10T00:00:00.000Z'),
            },
          ],
          milestones: [],
        },
      ]);
      notificationFindManyMock.mockResolvedValueOnce([]);
      notificationCreateManyMock.mockResolvedValueOnce({ count: 1 });

      await service.ensureForProjects(['p-paused', 'p-no-owner']);

      expect(notificationCreateManyMock).toHaveBeenCalledWith({
        data: [
          {
            userId: 'u-1',
            type: 'overdue.project',
            title: '项目已逾期：暂停项目',
            body: '',
            link: '/projects/p-paused',
            targetKey: 'p-paused',
          },
        ],
      });
    });

    it('does not query notification table when nothing is overdue', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      projectFindManyMock.mockResolvedValue([
        {
          id: 'p-done',
          name: 'Done Project',
          status: 'done',
          endDate: new Date('2026-01-01T00:00:00.000Z'),
          members: [{ userId: 'u-1' }],
          tasks: [],
          milestones: [],
        },
      ]);

      await service.ensureForProjects(['p-done']);

      expect(notificationFindManyMock).not.toHaveBeenCalled();
      expect(notificationCreateManyMock).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('clamps take between 1 and 50 and queries user notifications', async () => {
      notificationFindManyMock.mockResolvedValue([{ id: 'n-1' }]);

      await expect(service.list('u-1', 20)).resolves.toEqual([{ id: 'n-1' }]);
      expect(notificationFindManyMock).toHaveBeenLastCalledWith({
        where: { userId: 'u-1' },
        select: notificationSelect,
        orderBy: { createdAt: 'desc' },
        take: 20,
      });

      await service.list('u-1', 0);
      expect(notificationFindManyMock).toHaveBeenLastCalledWith({
        where: { userId: 'u-1' },
        select: notificationSelect,
        orderBy: { createdAt: 'desc' },
        take: 1,
      });

      await service.list('u-1', -10);
      expect(notificationFindManyMock).toHaveBeenLastCalledWith({
        where: { userId: 'u-1' },
        select: notificationSelect,
        orderBy: { createdAt: 'desc' },
        take: 1,
      });

      await service.list('u-1', 51);
      expect(notificationFindManyMock).toHaveBeenLastCalledWith({
        where: { userId: 'u-1' },
        select: notificationSelect,
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      await service.list('u-1', 200);
      expect(notificationFindManyMock).toHaveBeenLastCalledWith({
        where: { userId: 'u-1' },
        select: notificationSelect,
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
    });
  });

  describe('unreadCount', () => {
    it('counts unread notifications for userId and wraps { count }', async () => {
      notificationCountMock.mockResolvedValue(4);

      await expect(service.unreadCount('u-1')).resolves.toEqual({ count: 4 });
      expect(notificationCountMock).toHaveBeenCalledWith({
        where: { userId: 'u-1', readAt: null },
      });
    });
  });

  describe('markRead', () => {
    it('throws NotFoundException when notification is missing or belongs to another user', async () => {
      notificationFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.markRead('u-1', 'n-missing')).rejects.toThrow(
        new NotFoundException('通知不存在'),
      );

      notificationFindUniqueMock.mockResolvedValueOnce({
        userId: 'u-other',
        readAt: null,
      });
      await expect(service.markRead('u-1', 'n-other')).rejects.toThrow(
        new NotFoundException('通知不存在'),
      );

      expect(notificationFindUniqueOrThrowMock).not.toHaveBeenCalled();
      expect(notificationUpdateMock).not.toHaveBeenCalled();
    });

    it('returns existing read notification via findUniqueOrThrow without updating readAt', async () => {
      const existing = {
        id: 'n-1',
        type: 'chat.message',
        title: 'msg',
        body: '',
        link: '',
        readAt: new Date('2026-01-01T00:00:00.000Z'),
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      notificationFindUniqueMock.mockResolvedValue({
        userId: 'u-1',
        readAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      notificationFindUniqueOrThrowMock.mockResolvedValue(existing);

      await expect(service.markRead('u-1', 'n-1')).resolves.toEqual(existing);
      expect(notificationFindUniqueOrThrowMock).toHaveBeenCalledWith({
        where: { id: 'n-1' },
        select: notificationSelect,
      });
      expect(notificationUpdateMock).not.toHaveBeenCalled();
    });

    it('marks unread owned notification as read and returns updated row', async () => {
      const updated = {
        id: 'n-2',
        type: 'task.assigned',
        title: 'Assigned',
        body: '',
        link: '/projects/p-1',
        readAt: new Date('2026-06-15T12:00:00.000Z'),
        createdAt: new Date('2026-06-15T11:00:00.000Z'),
      };
      notificationFindUniqueMock.mockResolvedValue({
        userId: 'u-1',
        readAt: null,
      });
      notificationUpdateMock.mockResolvedValue(updated);

      await expect(service.markRead('u-1', 'n-2')).resolves.toEqual(updated);
      expect(notificationUpdateMock).toHaveBeenCalledWith({
        where: { id: 'n-2' },
        data: { readAt: expect.any(Date) as unknown },
        select: notificationSelect,
      });
    });
  });

  describe('markAllRead', () => {
    it('updates all unread notifications for userId and returns { ok: true }', async () => {
      notificationUpdateManyMock.mockResolvedValue({ count: 3 });

      await expect(service.markAllRead('u-1')).resolves.toEqual({ ok: true });
      expect(notificationUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1', readAt: null },
        data: { readAt: expect.any(Date) as unknown },
      });
    });
  });
});
