import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DashboardService } from './dashboard.service';

function makeRoles(codes: string[]) {
  return [
    {
      role: {
        permissions: codes.map((code) => ({ permission: { code } })),
      },
    },
  ];
}

describe('DashboardService', () => {
  let service: DashboardService;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let projectFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let taskFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let taskCountMock: jest.Mock<Promise<number>, [unknown]>;
  let announcementCountMock: jest.Mock<Promise<number>, []>;
  let announcementReadCountMock: jest.Mock<Promise<number>, [unknown]>;
  let approvalCountMock: jest.Mock<Promise<number>, [unknown]>;
  let personalTaskCountMock: jest.Mock<Promise<number>, [unknown]>;
  let conversationMemberFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let messageCountMock: jest.Mock<Promise<number>, [unknown]>;
  let reportCountMock: jest.Mock<Promise<number>, [unknown]>;
  let bountyCountMock: jest.Mock<Promise<number>, [unknown]>;
  let ensureForProjectsMock: jest.Mock<Promise<void>, [string[]]>;

  beforeEach(async () => {
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    projectFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    taskFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    taskCountMock = jest.fn<Promise<number>, [unknown]>();
    announcementCountMock = jest.fn<Promise<number>, []>();
    announcementReadCountMock = jest.fn<Promise<number>, [unknown]>();
    approvalCountMock = jest.fn<Promise<number>, [unknown]>();
    personalTaskCountMock = jest.fn<Promise<number>, [unknown]>();
    conversationMemberFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    messageCountMock = jest.fn<Promise<number>, [unknown]>();
    reportCountMock = jest.fn<Promise<number>, [unknown]>();
    bountyCountMock = jest.fn<Promise<number>, [unknown]>();
    ensureForProjectsMock = jest.fn<Promise<void>, [string[]]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardService,
        {
          provide: PrismaService,
          useValue: {
            userRole: { findMany: userRoleFindManyMock },
            project: { findMany: projectFindManyMock },
            task: { findMany: taskFindManyMock, count: taskCountMock },
            announcement: { count: announcementCountMock },
            announcementRead: { count: announcementReadCountMock },
            approval: { count: approvalCountMock },
            personalTask: { count: personalTaskCountMock },
            conversationMember: { findMany: conversationMemberFindManyMock },
            message: { count: messageCountMock },
            report: { count: reportCountMock },
            bounty: { count: bountyCountMock },
          },
        },
        {
          provide: NotificationsService,
          useValue: { ensureForProjects: ensureForProjectsMock },
        },
      ],
    }).compile();

    service = moduleRef.get(DashboardService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function stubCommonCounts(overrides?: {
    announcementTotal?: number;
    announcementRead?: number;
  }) {
    taskCountMock.mockResolvedValue(2);
    announcementCountMock.mockResolvedValue(overrides?.announcementTotal ?? 5);
    announcementReadCountMock.mockResolvedValue(
      overrides?.announcementRead ?? 2,
    );
    approvalCountMock.mockResolvedValue(1);
    personalTaskCountMock.mockResolvedValue(4);
    conversationMemberFindManyMock.mockResolvedValue([
      {
        conversationId: 'c-1',
        lastReadAt: new Date('2026-06-14T00:00:00.000Z'),
      },
      { conversationId: 'c-2', lastReadAt: null },
    ]);
    messageCountMock.mockResolvedValue(6);
    reportCountMock.mockResolvedValue(3);
    ensureForProjectsMock.mockResolvedValue(undefined);
  }

  describe('get', () => {
    it('aggregates user metrics without admin keys for non-viewAll user and clamps negative unreadAnnouncements', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      userRoleFindManyMock.mockResolvedValue(makeRoles(['project.create']));
      projectFindManyMock.mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }]);
      taskFindManyMock.mockResolvedValue([
        { status: 'todo', dueDate: new Date('2026-06-14T00:00:00.000Z') },
        { status: 'doing', dueDate: new Date('2026-06-15T00:00:00.000Z') },
        { status: 'review', dueDate: null },
      ]);
      stubCommonCounts({ announcementTotal: 2, announcementRead: 5 });

      const res = await service.get('u-1');

      expect(userRoleFindManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1' },
        select: {
          role: {
            select: {
              permissions: {
                select: { permission: { select: { code: true } } },
              },
            },
          },
        },
      });
      expect(projectFindManyMock).toHaveBeenCalledTimes(1);
      expect(projectFindManyMock).toHaveBeenCalledWith({
        where: { members: { some: { userId: 'u-1' } } },
        select: { id: true },
      });
      expect(ensureForProjectsMock).toHaveBeenCalledWith(['p-1', 'p-2']);

      expect(taskFindManyMock).toHaveBeenCalledWith({
        where: { assigneeId: 'u-1', status: { notIn: ['done', 'closed'] } },
        select: { status: true, dueDate: true },
      });
      expect(taskCountMock).toHaveBeenCalledWith({
        where: {
          status: 'review',
          project: {
            members: { some: { userId: 'u-1', projectRole: 'owner' } },
          },
        },
      });
      expect(announcementCountMock).toHaveBeenCalledWith();
      expect(announcementReadCountMock).toHaveBeenCalledWith({
        where: { userId: 'u-1' },
      });
      expect(approvalCountMock).not.toHaveBeenCalled();
      expect(personalTaskCountMock).toHaveBeenCalledWith({
        where: { ownerId: 'u-1', status: { not: 'done' } },
      });
      expect(conversationMemberFindManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1' },
        select: { conversationId: true, lastReadAt: true },
      });
      expect(messageCountMock).toHaveBeenCalledWith({
        where: {
          senderId: { not: 'u-1' },
          OR: [
            {
              conversationId: 'c-1',
              createdAt: { gt: new Date('2026-06-14T00:00:00.000Z') },
            },
            { conversationId: 'c-2' },
          ],
        },
      });
      expect(reportCountMock).toHaveBeenCalledWith({
        where: { recipientId: 'u-1', readAt: null },
      });
      expect(bountyCountMock).not.toHaveBeenCalled();

      expect(res).toEqual({
        myOpenTasks: 3,
        myOverdueTasks: 1,
        awaitingMyAcceptance: 2,
        unreadAnnouncements: 0,
        pendingApprovals: 0,
        personalOpenTasks: 4,
        unreadMessages: 6,
        unreadReports: 3,
      });
      expect('activeProjects' in res).toBe(false);
      expect('overdueProjects' in res).toBe(false);
      expect('openBounties' in res).toBe(false);
    });

    it('counts pendingApprovals across active step assignees and legacy no-step rows when approval.review is granted', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      userRoleFindManyMock.mockResolvedValue(makeRoles(['approval.review']));
      projectFindManyMock.mockResolvedValue([{ id: 'p-1' }]);
      taskFindManyMock.mockResolvedValue([]);
      stubCommonCounts({ announcementTotal: 2, announcementRead: 2 });
      approvalCountMock.mockResolvedValue(3);

      const res = await service.get('u-reviewer');

      expect(approvalCountMock).toHaveBeenCalledWith({
        where: {
          status: 'pending',
          OR: [
            {
              steps: {
                some: {
                  status: 'pending',
                  assignees: {
                    some: { userId: 'u-reviewer', status: 'pending' },
                  },
                },
              },
            },
            { steps: { none: {} }, approverId: 'u-reviewer' },
          ],
        },
      });
      expect(res.pendingApprovals).toBe(3);
    });

    it('still invokes ensureForProjects([]) when non-viewAll user has no visible projects', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      userRoleFindManyMock.mockResolvedValue([]);
      projectFindManyMock.mockResolvedValue([]);
      taskFindManyMock.mockResolvedValue([]);
      stubCommonCounts({ announcementTotal: 4, announcementRead: 1 });
      conversationMemberFindManyMock.mockResolvedValue([]);

      const res = await service.get('u-empty');

      expect(ensureForProjectsMock).toHaveBeenCalledWith([]);
      expect(res.unreadAnnouncements).toBe(3);
      expect(res.myOpenTasks).toBe(0);
      expect(res.myOverdueTasks).toBe(0);
      expect(res.unreadMessages).toBe(0);
      expect(messageCountMock).not.toHaveBeenCalled();
    });

    it('includes global activeProjects, overdueProjects (active + paused), and openBounties when project.view_all is granted', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      userRoleFindManyMock.mockResolvedValue(makeRoles(['project.view_all']));
      projectFindManyMock
        .mockResolvedValueOnce([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }])
        .mockResolvedValueOnce([
          { status: 'active', endDate: new Date('2026-06-14T00:00:00.000Z') },
          { status: 'active', endDate: new Date('2026-06-15T00:00:00.000Z') },
          { status: 'paused', endDate: new Date('2026-06-10T00:00:00.000Z') },
          { status: 'paused', endDate: null },
          { status: 'planning', endDate: new Date('2026-06-01T00:00:00.000Z') },
          { status: 'done', endDate: new Date('2026-06-01T00:00:00.000Z') },
          { status: 'archived', endDate: new Date('2026-06-01T00:00:00.000Z') },
        ]);
      taskFindManyMock.mockResolvedValue([]);
      stubCommonCounts({ announcementTotal: 3, announcementRead: 1 });
      bountyCountMock.mockResolvedValue(7);

      const res = await service.get('u-admin');

      expect(projectFindManyMock).toHaveBeenNthCalledWith(1, {
        where: {},
        select: { id: true },
      });
      expect(ensureForProjectsMock).toHaveBeenCalledWith(['p-1', 'p-2', 'p-3']);
      expect(projectFindManyMock).toHaveBeenNthCalledWith(2, {
        select: { status: true, endDate: true },
      });
      expect(bountyCountMock).toHaveBeenCalledWith({
        where: { status: 'open' },
      });

      expect(res.unreadAnnouncements).toBe(2);
      expect(res.activeProjects).toBe(2);
      expect(res.overdueProjects).toBe(2);
      expect(res.openBounties).toBe(7);
    });
  });

  describe('tasks', () => {
    const taskSelect = {
      id: true,
      title: true,
      status: true,
      dueDate: true,
      project: { select: { id: true, name: true } },
    };

    it('throws BadRequestException for invalid bucket without querying Prisma', async () => {
      await expect(service.tasks('u-1', 'closed')).rejects.toThrow(
        new BadRequestException('bucket 只能是 open、overdue 或 acceptance'),
      );
      await expect(service.tasks('u-1', '')).rejects.toThrow(
        new BadRequestException('bucket 只能是 open、overdue 或 acceptance'),
      );

      expect(taskFindManyMock).not.toHaveBeenCalled();
    });

    it('returns all open assigned tasks with overdue flag for bucket=open and filters overdue-only for bucket=overdue', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      const rows = [
        {
          id: 't-past',
          title: '逾期任务',
          status: 'doing',
          dueDate: new Date('2026-06-14T00:00:00.000Z'),
          project: { id: 'p-1', name: '核心平台' },
        },
        {
          id: 't-today',
          title: '今日到期',
          status: 'todo',
          dueDate: new Date('2026-06-15T00:00:00.000Z'),
          project: { id: 'p-1', name: '核心平台' },
        },
        {
          id: 't-null',
          title: '无截止日',
          status: 'review',
          dueDate: null,
          project: { id: 'p-2', name: '辅助工具' },
        },
      ];
      taskFindManyMock.mockResolvedValue(rows);

      const openRes = await service.tasks('u-1', 'open');
      expect(taskFindManyMock).toHaveBeenLastCalledWith({
        where: { assigneeId: 'u-1', status: { notIn: ['done', 'closed'] } },
        select: taskSelect,
        orderBy: { dueDate: 'asc' },
      });
      expect(openRes).toEqual([
        { ...rows[0], overdue: true },
        { ...rows[1], overdue: false },
        { ...rows[2], overdue: false },
      ]);

      const overdueRes = await service.tasks('u-1', 'overdue');
      expect(overdueRes).toEqual([{ ...rows[0], overdue: true }]);
    });

    it('returns review tasks in owned projects with overdue flag for bucket=acceptance', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      const rows = [
        {
          id: 't-rev-1',
          title: '待验收逾期',
          status: 'review',
          dueDate: new Date('2026-06-10T00:00:00.000Z'),
          project: { id: 'p-1', name: '核心平台' },
        },
        {
          id: 't-rev-2',
          title: '待验收正常',
          status: 'review',
          dueDate: new Date('2026-06-20T00:00:00.000Z'),
          project: { id: 'p-1', name: '核心平台' },
        },
      ];
      taskFindManyMock.mockResolvedValue(rows);

      const res = await service.tasks('u-owner', 'acceptance');

      expect(taskFindManyMock).toHaveBeenCalledWith({
        where: {
          status: 'review',
          project: {
            members: { some: { userId: 'u-owner', projectRole: 'owner' } },
          },
        },
        select: taskSelect,
        orderBy: { updatedAt: 'desc' },
      });
      expect(userRoleFindManyMock).not.toHaveBeenCalled();
      expect(res).toEqual([
        { ...rows[0], overdue: true },
        { ...rows[1], overdue: false },
      ]);
    });
  });
});
