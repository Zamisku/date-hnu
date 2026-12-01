import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { RealtimeService } from '../realtime/realtime.service';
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

const emailPrefSelect = {
  enabled: true,
  taskAssigned: true,
  approvalPending: true,
  approvalResult: true,
  overdueReminder: true,
  reportReceived: true,
  announcement: true,
};

describe('NotificationsService', () => {
  let service: NotificationsService;
  let notificationFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let notificationCreateManyAndReturnMock: jest.Mock<
    Promise<unknown[]>,
    [unknown]
  >;
  let notificationCountMock: jest.Mock<Promise<number>, [unknown]>;
  let notificationFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationFindUniqueOrThrowMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notificationUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let emailPrefFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let emailPrefUpsertMock: jest.Mock<Promise<unknown>, [unknown]>;
  let emailSendMailMock: jest.Mock<Promise<unknown>, [unknown]>;
  let emailGetStatusMock: jest.Mock<unknown, []>;
  let emitToUserMock: jest.Mock<void, [string, string, unknown]>;

  beforeEach(async () => {
    notificationFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    notificationCreateManyAndReturnMock = jest.fn<
      Promise<unknown[]>,
      [unknown]
    >();
    notificationCountMock = jest.fn<Promise<number>, [unknown]>();
    notificationFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationFindUniqueOrThrowMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    notificationUpdateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    projectFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    userFindManyMock = jest
      .fn<Promise<unknown[]>, [unknown]>()
      .mockResolvedValue([]);
    userFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    emailPrefFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    emailPrefUpsertMock = jest.fn<Promise<unknown>, [unknown]>();
    emailSendMailMock = jest
      .fn<Promise<unknown>, [unknown]>()
      .mockResolvedValue({
        sent: false,
        skipped: true,
        reason: 'SMTP not configured',
      });
    emailGetStatusMock = jest.fn<unknown, []>();
    emitToUserMock = jest.fn<void, [string, string, unknown]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        NotificationsService,
        {
          provide: PrismaService,
          useValue: {
            notification: {
              findMany: notificationFindManyMock,
              createManyAndReturn: notificationCreateManyAndReturnMock,
              count: notificationCountMock,
              findUnique: notificationFindUniqueMock,
              findUniqueOrThrow: notificationFindUniqueOrThrowMock,
              update: notificationUpdateMock,
              updateMany: notificationUpdateManyMock,
            },
            project: {
              findMany: projectFindManyMock,
            },
            user: {
              findMany: userFindManyMock,
              findUnique: userFindUniqueMock,
            },
            emailPreference: {
              findUnique: emailPrefFindUniqueMock,
              upsert: emailPrefUpsertMock,
            },
          },
        },
        {
          provide: EmailService,
          useValue: {
            sendMail: emailSendMailMock,
            getStatus: emailGetStatusMock,
          },
        },
        {
          provide: RealtimeService,
          useValue: {
            emitToUser: emitToUserMock,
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
      expect(notificationCreateManyAndReturnMock).not.toHaveBeenCalled();
      expect(emitToUserMock).not.toHaveBeenCalled();
      expect(emailSendMailMock).not.toHaveBeenCalled();
    });

    it('deduplicates in-batch and against existing unread rows, pushes notification:new, and dispatches emails', async () => {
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

      const createdAt = new Date('2026-06-15T12:00:00.000Z');
      notificationFindManyMock.mockResolvedValue([
        { userId: 'u-1', type: 'task.assigned', targetKey: 't-1' },
      ]);
      notificationCreateManyAndReturnMock.mockResolvedValue([
        {
          id: 'n-1',
          userId: 'u-2',
          type: 'task.assigned',
          title: 'Different user same target',
          body: '',
          link: '',
          readAt: null,
          createdAt,
        },
        {
          id: 'n-2',
          userId: 'u-1',
          type: 'comment.mention',
          title: 'Different type same user+target',
          body: '',
          link: '',
          readAt: null,
          createdAt,
        },
      ]);
      userFindManyMock.mockResolvedValue([
        {
          id: 'u-2',
          username: 'bob',
          email: 'bob@lab.local',
          emailPreference: null,
        },
      ]);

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

      expect(notificationCreateManyAndReturnMock).toHaveBeenCalledWith({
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
        select: {
          userId: true,
          ...notificationSelect,
        },
      });

      expect(emitToUserMock).toHaveBeenCalledTimes(2);
      expect(emitToUserMock).toHaveBeenCalledWith('u-2', 'notification:new', {
        id: 'n-1',
        type: 'task.assigned',
        title: 'Different user same target',
        body: '',
        link: '',
        readAt: null,
        createdAt: '2026-06-15T12:00:00.000Z',
      });
      expect(emitToUserMock).toHaveBeenCalledWith('u-1', 'notification:new', {
        id: 'n-2',
        type: 'comment.mention',
        title: 'Different type same user+target',
        body: '',
        link: '',
        readAt: null,
        createdAt: '2026-06-15T12:00:00.000Z',
      });

      expect(emailSendMailMock).toHaveBeenCalledTimes(1);
      expect(emailSendMailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'bob@lab.local',
          subject: '[项目管理平台] Different user same target',
          type: 'task.assigned',
          userId: 'u-2',
        }),
      );
    });

    it('skips createManyAndReturn when all items already exist unread, and skips email lookup for chat.message', async () => {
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

      expect(notificationCreateManyAndReturnMock).not.toHaveBeenCalled();

      const createdAt = new Date('2026-06-15T12:00:00.000Z');
      notificationFindManyMock.mockResolvedValueOnce([]);
      notificationCreateManyAndReturnMock.mockResolvedValueOnce([
        {
          id: 'n-chat',
          userId: 'u-1',
          type: 'chat.message',
          title: 'msg',
          body: 'explicit body',
          link: '/messages?id=c-1',
          readAt: null,
          createdAt,
        },
      ]);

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

      expect(notificationCreateManyAndReturnMock).toHaveBeenCalledWith({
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
        select: {
          userId: true,
          ...notificationSelect,
        },
      });
      expect(userFindManyMock).not.toHaveBeenCalled();
      expect(emailSendMailMock).not.toHaveBeenCalled();
    });

    it('respects user email preferences (master toggle and per-type toggle) and isolates email errors from in-app delivery', async () => {
      const createdAt = new Date('2026-06-15T12:00:00.000Z');
      notificationFindManyMock.mockResolvedValueOnce([]);
      notificationCreateManyAndReturnMock.mockResolvedValueOnce([
        {
          id: 'n-a',
          userId: 'u-disabled-all',
          type: 'report.received',
          title: '收到汇报',
          body: '周报',
          link: '/reports?id=r-1',
          readAt: null,
          createdAt,
        },
        {
          id: 'n-b',
          userId: 'u-disabled-type',
          type: 'report.received',
          title: '收到汇报',
          body: '周报',
          link: '/reports?id=r-1',
          readAt: null,
          createdAt,
        },
        {
          id: 'n-c',
          userId: 'u-enabled',
          type: 'report.received',
          title: '收到汇报',
          body: '周报',
          link: '/reports?id=r-1',
          readAt: null,
          createdAt,
        },
      ]);
      userFindManyMock.mockResolvedValueOnce([
        {
          id: 'u-disabled-all',
          username: 'a',
          email: 'a@lab.local',
          emailPreference: {
            enabled: false,
            taskAssigned: true,
            approvalPending: true,
            approvalResult: true,
            overdueReminder: true,
            reportReceived: true,
            announcement: true,
          },
        },
        {
          id: 'u-disabled-type',
          username: 'b',
          email: 'b@lab.local',
          emailPreference: {
            enabled: true,
            taskAssigned: true,
            approvalPending: true,
            approvalResult: true,
            overdueReminder: true,
            reportReceived: false,
            announcement: true,
          },
        },
        {
          id: 'u-enabled',
          username: 'c',
          email: 'c@lab.local',
          emailPreference: {
            enabled: true,
            taskAssigned: false,
            approvalPending: false,
            approvalResult: false,
            overdueReminder: false,
            reportReceived: true,
            announcement: false,
          },
        },
      ]);
      emailSendMailMock.mockRejectedValueOnce(new Error('SMTP exploded'));

      await expect(
        service.notify([
          {
            userId: 'u-disabled-all',
            type: 'report.received',
            title: '收到汇报',
            body: '周报',
            link: '/reports?id=r-1',
            targetKey: 'r-1',
          },
          {
            userId: 'u-disabled-type',
            type: 'report.received',
            title: '收到汇报',
            body: '周报',
            link: '/reports?id=r-1',
            targetKey: 'r-1',
          },
          {
            userId: 'u-enabled',
            type: 'report.received',
            title: '收到汇报',
            body: '周报',
            link: '/reports?id=r-1',
            targetKey: 'r-1',
          },
        ]),
      ).resolves.toBeUndefined();

      expect(emitToUserMock).toHaveBeenCalledTimes(3);
      expect(emailSendMailMock).toHaveBeenCalledTimes(1);
      expect(emailSendMailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'c@lab.local',
          type: 'report.received',
          userId: 'u-enabled',
        }),
      );

      // Even if user lookup throws inside dispatchEmails, notify must not reject
      notificationFindManyMock.mockResolvedValueOnce([]);
      notificationCreateManyAndReturnMock.mockResolvedValueOnce([
        {
          id: 'n-d',
          userId: 'u-enabled',
          type: 'approval.pending',
          title: '待审批',
          body: '',
          link: '/approvals?id=a-1',
          readAt: null,
          createdAt,
        },
      ]);
      userFindManyMock.mockRejectedValueOnce(new Error('DB temporarily down'));

      await expect(
        service.notify([
          {
            userId: 'u-enabled',
            type: 'approval.pending',
            title: '待审批',
            link: '/approvals?id=a-1',
            targetKey: 'a-1',
          },
        ]),
      ).resolves.toBeUndefined();
    });
  });

  describe('ensureForProjects', () => {
    it('returns early when projectIds is empty', async () => {
      await service.ensureForProjects([]);

      expect(projectFindManyMock).not.toHaveBeenCalled();
      expect(notificationFindManyMock).not.toHaveBeenCalled();
      expect(notificationCreateManyAndReturnMock).not.toHaveBeenCalled();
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
      notificationCreateManyAndReturnMock.mockResolvedValue([]);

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

      expect(notificationCreateManyAndReturnMock).toHaveBeenCalledWith({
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
        select: {
          userId: true,
          ...notificationSelect,
        },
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
      notificationCreateManyAndReturnMock.mockResolvedValueOnce([]);

      await service.ensureForProjects(['p-paused', 'p-no-owner']);

      expect(notificationCreateManyAndReturnMock).toHaveBeenCalledWith({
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
        select: {
          userId: true,
          ...notificationSelect,
        },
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
      expect(notificationCreateManyAndReturnMock).not.toHaveBeenCalled();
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

  describe('email preferences, status, and test email', () => {
    it('returns default email preferences when no DB record exists and persisted row when present', async () => {
      emailPrefFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.getEmailPreferences('u-1')).resolves.toEqual({
        enabled: true,
        taskAssigned: true,
        approvalPending: true,
        approvalResult: true,
        overdueReminder: true,
        reportReceived: true,
        announcement: true,
      });

      const saved = {
        enabled: true,
        taskAssigned: false,
        approvalPending: true,
        approvalResult: false,
        overdueReminder: true,
        reportReceived: true,
        announcement: false,
      };
      emailPrefFindUniqueMock.mockResolvedValueOnce(saved);
      await expect(service.getEmailPreferences('u-1')).resolves.toEqual(saved);
    });

    it('upserts partial email preference updates cleanly', async () => {
      const updated = {
        enabled: true,
        taskAssigned: false,
        approvalPending: true,
        approvalResult: false,
        overdueReminder: true,
        reportReceived: true,
        announcement: true,
      };
      emailPrefUpsertMock.mockResolvedValue(updated);

      await expect(
        service.updateEmailPreferences('u-1', {
          taskAssigned: false,
          approvalResult: false,
        }),
      ).resolves.toEqual(updated);

      expect(emailPrefUpsertMock).toHaveBeenCalledWith({
        where: { userId: 'u-1' },
        create: {
          userId: 'u-1',
          enabled: true,
          taskAssigned: false,
          approvalPending: true,
          approvalResult: false,
          overdueReminder: true,
          reportReceived: true,
          announcement: true,
        },
        update: {
          taskAssigned: false,
          approvalResult: false,
        },
        select: emailPrefSelect,
      });
    });

    it('delegates getEmailStatus to EmailService', () => {
      emailGetStatusMock.mockReturnValue({ configured: false });
      expect(service.getEmailStatus()).toEqual({ configured: false });
      expect(emailGetStatusMock).toHaveBeenCalledTimes(1);
    });

    it('sendTestEmail uses explicit recipient, falls back to user email, and rejects missing user', async () => {
      await expect(
        service.sendTestEmail('u-admin', ' smtp-check@e2e.local '),
      ).resolves.toEqual({
        sent: false,
        skipped: true,
        reason: 'SMTP not configured',
      });
      expect(userFindUniqueMock).not.toHaveBeenCalled();
      expect(emailSendMailMock).toHaveBeenCalledWith({
        to: 'smtp-check@e2e.local',
        subject: '[项目管理平台] 邮件通知测试',
        text: '这是一封来自项目管理平台的 SMTP 测试邮件。如果您收到此邮件，说明邮件通知服务已配置成功。',
        type: 'email.test',
        userId: 'u-admin',
      });

      userFindUniqueMock.mockResolvedValueOnce({ email: 'admin@lab.local' });
      await service.sendTestEmail('u-admin');
      expect(userFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'u-admin' },
        select: { email: true },
      });
      expect(emailSendMailMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ to: 'admin@lab.local', userId: 'u-admin' }),
      );

      userFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.sendTestEmail('u-missing')).rejects.toThrow(
        new NotFoundException('用户不存在'),
      );
    });
  });
});
