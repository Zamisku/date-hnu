import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { SearchService } from './search.service';

function makeRoles(codes: string[]) {
  return [
    {
      role: {
        permissions: codes.map((code) => ({ permission: { code } })),
      },
    },
  ];
}

describe('SearchService', () => {
  let service: SearchService;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let projectFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let taskFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let announcementFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let personalTaskFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let messageFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let documentFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let approvalFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let reportFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;

  beforeEach(async () => {
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    userFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    projectFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    taskFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    announcementFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    personalTaskFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    messageFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    documentFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    approvalFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    reportFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        SearchService,
        {
          provide: PrismaService,
          useValue: {
            userRole: { findMany: userRoleFindManyMock },
            user: { findMany: userFindManyMock },
            project: { findMany: projectFindManyMock },
            task: { findMany: taskFindManyMock },
            announcement: { findMany: announcementFindManyMock },
            personalTask: { findMany: personalTaskFindManyMock },
            message: { findMany: messageFindManyMock },
            document: { findMany: documentFindManyMock },
            approval: { findMany: approvalFindManyMock },
            report: { findMany: reportFindManyMock },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(SearchService);
  });

  function stubEmptyBuckets() {
    userFindManyMock.mockResolvedValue([]);
    projectFindManyMock.mockResolvedValue([]);
    taskFindManyMock.mockResolvedValue([]);
    announcementFindManyMock.mockResolvedValue([]);
    personalTaskFindManyMock.mockResolvedValue([]);
    messageFindManyMock.mockResolvedValue([]);
    documentFindManyMock.mockResolvedValue([]);
    approvalFindManyMock.mockResolvedValue([]);
    reportFindManyMock.mockResolvedValue([]);
  }

  describe('query normalization and validation', () => {
    it('throws BadRequestException for empty or whitespace-only query without hitting Prisma', async () => {
      await expect(service.search('u-1', '')).rejects.toThrow(
        new BadRequestException('请输入关键词'),
      );
      await expect(service.search('u-1', '   \t\n  ')).rejects.toThrow(
        new BadRequestException('请输入关键词'),
      );

      expect(userRoleFindManyMock).not.toHaveBeenCalled();
      expect(userFindManyMock).not.toHaveBeenCalled();
      expect(projectFindManyMock).not.toHaveBeenCalled();
      expect(documentFindManyMock).not.toHaveBeenCalled();
    });

    it('trims whitespace first and slices keyword to 40 characters', async () => {
      userRoleFindManyMock.mockResolvedValue([]);
      stubEmptyBuckets();

      const raw = `   ${'a'.repeat(50)}   `;
      await service.search('u-1', raw);

      const expectedContains = {
        contains: 'a'.repeat(40),
        mode: 'insensitive',
      };
      expect(userFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'active',
            OR: [
              { username: expectedContains },
              { email: expectedContains },
              { studentNo: expectedContains },
            ],
          },
        }),
      );
    });
  });

  describe('RBAC and visibility scoping', () => {
    it('scopes projects/tasks/documents to member projects and skips approvals/reports for basic user', async () => {
      userRoleFindManyMock.mockResolvedValue(makeRoles(['project.create']));
      stubEmptyBuckets();

      const users = [{ id: 'u-2', username: 'bob', email: 'bob@lab.local' }];
      const projects = [{ id: 'p-1', name: 'Alpha' }];
      const tasks = [
        {
          id: 't-1',
          title: 'Alpha Task',
          project: { id: 'p-1', name: 'Alpha' },
        },
      ];
      const announcements = [{ id: 'ann-1', title: 'Alpha Notice' }];
      const personalTasks = [{ id: 'pt-1', title: 'Alpha Personal' }];
      const githubDocuments = [
        { id: 'p-1', name: 'Alpha', githubRepo: 'org/alpha' },
      ];
      const localDocuments = [
        { id: 'd-1', title: 'Alpha Workspace Spec', projectId: null },
        { id: 'd-2', title: 'Alpha Project Spec', projectId: 'p-1' },
      ];

      userFindManyMock.mockResolvedValue(users);
      projectFindManyMock
        .mockResolvedValueOnce(projects)
        .mockResolvedValueOnce(githubDocuments);
      documentFindManyMock.mockResolvedValue(localDocuments);
      taskFindManyMock.mockResolvedValue(tasks);
      announcementFindManyMock.mockResolvedValue(announcements);
      personalTaskFindManyMock.mockResolvedValue(personalTasks);

      const res = await service.search('u-1', 'Alpha');

      const contains = { contains: 'Alpha', mode: 'insensitive' };
      const memberScope = { members: { some: { userId: 'u-1' } } };

      expect(userFindManyMock).toHaveBeenCalledWith({
        where: {
          status: 'active',
          OR: [
            { username: contains },
            { email: contains },
            { studentNo: contains },
          ],
        },
        select: { id: true, username: true, email: true },
        take: 8,
        orderBy: { username: 'asc' },
      });
      expect(projectFindManyMock).toHaveBeenNthCalledWith(1, {
        where: { AND: [memberScope, { name: contains }] },
        select: { id: true, name: true },
        take: 8,
        orderBy: { name: 'asc' },
      });
      expect(taskFindManyMock).toHaveBeenCalledWith({
        where: { title: contains, project: memberScope },
        select: {
          id: true,
          title: true,
          project: { select: { id: true, name: true } },
        },
        take: 8,
        orderBy: { updatedAt: 'desc' },
      });
      expect(announcementFindManyMock).toHaveBeenCalledWith({
        where: { OR: [{ title: contains }, { content: contains }] },
        select: { id: true, title: true },
        take: 8,
        orderBy: { createdAt: 'desc' },
      });
      expect(personalTaskFindManyMock).toHaveBeenCalledWith({
        where: { ownerId: 'u-1', title: contains },
        select: { id: true, title: true },
        take: 8,
        orderBy: { updatedAt: 'desc' },
      });
      expect(messageFindManyMock).toHaveBeenCalledWith({
        where: {
          body: contains,
          conversation: {
            members: { some: { userId: 'u-1' } },
          },
        },
        select: {
          body: true,
          conversationId: true,
          sender: { select: { id: true, username: true } },
          conversation: {
            select: {
              type: true,
              name: true,
              userLow: { select: { id: true, username: true } },
              userHigh: { select: { id: true, username: true } },
            },
          },
        },
        take: 8,
        orderBy: { createdAt: 'desc' },
      });
      expect(projectFindManyMock).toHaveBeenNthCalledWith(2, {
        where: {
          AND: [
            memberScope,
            { githubRepo: { not: '' } },
            { OR: [{ name: contains }, { githubRepo: contains }] },
          ],
        },
        select: { id: true, name: true, githubRepo: true },
        take: 8,
        orderBy: { name: 'asc' },
      });
      expect(documentFindManyMock).toHaveBeenCalledWith({
        where: {
          AND: [
            {
              OR: [{ projectId: null }, { project: memberScope }],
            },
            { OR: [{ title: contains }, { content: contains }] },
          ],
        },
        select: { id: true, title: true, projectId: true },
        take: 8,
        orderBy: { updatedAt: 'desc' },
      });
      expect(approvalFindManyMock).not.toHaveBeenCalled();
      expect(reportFindManyMock).not.toHaveBeenCalled();

      expect(res).toEqual({
        users,
        projects,
        tasks,
        announcements,
        approvals: [],
        reports: [],
        personalTasks,
        messages: [],
        documents: [...githubDocuments, ...localDocuments],
      });
    });

    it('uses empty projectWhere for project.view_all and queries approvals/reports when permitted (still user-scoped)', async () => {
      userRoleFindManyMock.mockResolvedValue(
        makeRoles(['project.view_all', 'approval.submit', 'report.submit']),
      );
      stubEmptyBuckets();

      const approvals = [{ id: 'ap-1', title: '请假申请' }];
      const reports = [{ id: 'rp-1', title: '周报' }];
      approvalFindManyMock.mockResolvedValue(approvals);
      reportFindManyMock.mockResolvedValue(reports);

      const res = await service.search('u-admin', '申请');

      const contains = { contains: '申请', mode: 'insensitive' };
      expect(projectFindManyMock).toHaveBeenNthCalledWith(1, {
        where: { AND: [{}, { name: contains }] },
        select: { id: true, name: true },
        take: 8,
        orderBy: { name: 'asc' },
      });
      expect(taskFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { title: contains, project: {} },
        }),
      );
      expect(projectFindManyMock).toHaveBeenNthCalledWith(2, {
        where: {
          AND: [
            {},
            { githubRepo: { not: '' } },
            { OR: [{ name: contains }, { githubRepo: contains }] },
          ],
        },
        select: { id: true, name: true, githubRepo: true },
        take: 8,
        orderBy: { name: 'asc' },
      });
      expect(documentFindManyMock).toHaveBeenCalledWith({
        where: {
          AND: [{}, { OR: [{ title: contains }, { content: contains }] }],
        },
        select: { id: true, title: true, projectId: true },
        take: 8,
        orderBy: { updatedAt: 'desc' },
      });
      expect(personalTaskFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { ownerId: 'u-admin', title: contains },
        }),
      );
      expect(approvalFindManyMock).toHaveBeenCalledWith({
        where: {
          title: contains,
          OR: [
            { applicantId: 'u-admin' },
            { approverId: 'u-admin' },
            {
              steps: {
                some: {
                  assignees: { some: { userId: 'u-admin' } },
                },
              },
            },
          ],
        },
        select: { id: true, title: true },
        take: 8,
        orderBy: { createdAt: 'desc' },
      });
      expect(reportFindManyMock).toHaveBeenCalledWith({
        where: {
          title: contains,
          OR: [{ authorId: 'u-admin' }, { recipientId: 'u-admin' }],
        },
        select: { id: true, title: true },
        take: 8,
        orderBy: { createdAt: 'desc' },
      });
      expect(res.approvals).toEqual(approvals);
      expect(res.reports).toEqual(reports);
    });

    it('gates approvals strictly on approval.submit (not approval.review) and independently from report.submit', async () => {
      userRoleFindManyMock.mockResolvedValue(makeRoles(['approval.review']));
      stubEmptyBuckets();

      const reviewOnlyRes = await service.search('u-reviewer', 'test');
      expect(approvalFindManyMock).not.toHaveBeenCalled();
      expect(reportFindManyMock).not.toHaveBeenCalled();
      expect(reviewOnlyRes.approvals).toEqual([]);
      expect(reviewOnlyRes.reports).toEqual([]);

      userRoleFindManyMock.mockResolvedValue(makeRoles(['approval.submit']));
      approvalFindManyMock.mockResolvedValue([{ id: 'ap-1', title: 'test' }]);
      const approvalOnlyRes = await service.search('u-submitter', 'test');
      expect(approvalFindManyMock).toHaveBeenCalledTimes(1);
      expect(reportFindManyMock).not.toHaveBeenCalled();
      expect(approvalOnlyRes.approvals).toEqual([
        { id: 'ap-1', title: 'test' },
      ]);
      expect(approvalOnlyRes.reports).toEqual([]);
    });
  });

  describe('message result transformation', () => {
    it('selects peer username for direct, group name/sender fallback for group, and truncates bodies > 80 chars with ellipsis', async () => {
      userRoleFindManyMock.mockResolvedValue([]);
      stubEmptyBuckets();

      const exactly80 = 'b'.repeat(80);
      const length81 = 'c'.repeat(81);

      messageFindManyMock.mockResolvedValue([
        {
          conversationId: 'c-1',
          body: exactly80,
          sender: { id: 'u-2', username: 'bob' },
          conversation: {
            type: 'direct',
            name: null,
            userLow: { id: 'u-1', username: 'alice' },
            userHigh: { id: 'u-2', username: 'bob' },
          },
        },
        {
          conversationId: 'c-2',
          body: length81,
          sender: { id: 'u-0', username: 'zoe' },
          conversation: {
            type: 'direct',
            name: null,
            userLow: { id: 'u-0', username: 'zoe' },
            userHigh: { id: 'u-1', username: 'alice' },
          },
        },
        {
          conversationId: 'c-group',
          body: 'group message hit',
          sender: { id: 'u-2', username: 'bob' },
          conversation: {
            type: 'group',
            name: '研发群',
            userLow: null,
            userHigh: null,
          },
        },
      ]);

      const res = await service.search('u-1', 'b');

      expect(res.messages).toEqual([
        {
          conversationId: 'c-1',
          username: 'bob',
          body: exactly80,
        },
        {
          conversationId: 'c-2',
          username: 'zoe',
          body: `${'c'.repeat(80)}…`,
        },
        {
          conversationId: 'c-group',
          username: '研发群',
          body: 'group message hit',
        },
      ]);
    });
  });
});
