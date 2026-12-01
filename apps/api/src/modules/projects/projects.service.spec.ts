import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma, ProjectRole, ProjectStatus, TaskStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProjectsService } from './projects.service';
import { assertProjectTransition } from './project-status';

interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  githubRepo: string;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  ownerId: string;
  createdAt: Date;
}

interface ProjectWithRelations extends ProjectRecord {
  members: {
    projectRole: ProjectRole;
    user: {
      id: string;
      username: string;
      email: string;
      studentNo: string | null;
    };
  }[];
  milestones: { id: string }[];
  tasks: { status: TaskStatus; milestoneId: string | null }[];
}

function makeProjectRecord(
  overrides: Partial<ProjectRecord> = {},
): ProjectRecord {
  return {
    id: 'p-1',
    name: '智能调度平台',
    description: '核心研发项目',
    githubRepo: 'lab/scheduler',
    status: 'active',
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: new Date('2099-12-31T00:00:00.000Z'),
    ownerId: 'u-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeProjectWithRelations(
  overrides: Partial<ProjectWithRelations> = {},
): ProjectWithRelations {
  return {
    ...makeProjectRecord(),
    members: [
      {
        projectRole: 'owner',
        user: {
          id: 'u-1',
          username: 'alice',
          email: 'alice@lab.edu',
          studentNo: '2024001',
        },
      },
      {
        projectRole: 'member',
        user: {
          id: 'u-2',
          username: 'bob',
          email: 'bob@lab.edu',
          studentNo: null,
        },
      },
    ],
    milestones: [],
    tasks: [],
    ...overrides,
  };
}

describe('ProjectsService', () => {
  let service: ProjectsService;
  let projectFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let projectFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectCreateMock: jest.Mock<Promise<ProjectRecord>, [unknown]>;
  let projectUpdateMock: jest.Mock<Promise<ProjectRecord>, [unknown]>;
  let userFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberCountMock: jest.Mock<Promise<number>, [unknown]>;
  let ensureForProjectsMock: jest.Mock<Promise<void>, [string[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    projectFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    projectFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    projectCreateMock = jest.fn<Promise<ProjectRecord>, [unknown]>();
    projectUpdateMock = jest.fn<Promise<ProjectRecord>, [unknown]>();
    userFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    memberFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    memberCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    memberUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    memberDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    memberCountMock = jest.fn<Promise<number>, [unknown]>();
    ensureForProjectsMock = jest.fn<Promise<void>, [string[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProjectsService,
        {
          provide: PrismaService,
          useValue: {
            project: {
              findMany: projectFindManyMock,
              findUnique: projectFindUniqueMock,
              create: projectCreateMock,
              update: projectUpdateMock,
            },
            user: { findUnique: userFindUniqueMock },
            projectMember: {
              findUnique: memberFindUniqueMock,
              create: memberCreateMock,
              update: memberUpdateMock,
              delete: memberDeleteMock,
              count: memberCountMock,
            },
          },
        },
        {
          provide: NotificationsService,
          useValue: { ensureForProjects: ensureForProjectsMock },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(ProjectsService);
  });

  describe('list', () => {
    it('filters by membership when viewAll is false and computes progress/overdue/myRole', async () => {
      const p1 = makeProjectWithRelations({
        id: 'p-1',
        status: 'active',
        endDate: new Date('2020-01-01T00:00:00.000Z'),
        milestones: [{ id: 'm-1' }, { id: 'm-2' }],
        tasks: [
          { status: 'done', milestoneId: 'm-1' },
          { status: 'doing', milestoneId: 'm-1' },
          { status: 'closed', milestoneId: 'm-1' },
          { status: 'done', milestoneId: 'm-2' },
        ],
      });
      projectFindManyMock.mockResolvedValue([p1]);
      ensureForProjectsMock.mockResolvedValue(undefined);

      const result = await service.list('u-2', false);

      expect(projectFindManyMock).toHaveBeenCalledWith({
        where: { members: { some: { userId: 'u-2' } } },
        orderBy: { createdAt: 'desc' },
        include: {
          members: { select: expect.any(Object) as unknown },
          milestones: { select: { id: true } },
          tasks: { select: { status: true, milestoneId: true } },
        },
      });
      expect(ensureForProjectsMock).toHaveBeenCalledWith(['p-1']);
      expect(result).toEqual([
        {
          id: 'p-1',
          name: '智能调度平台',
          status: 'active',
          endDate: p1.endDate,
          memberCount: 2,
          myRole: 'member',
          progress: 75,
          overdue: true,
        },
      ]);
    });

    it('uses empty where when viewAll is true, returns myRole=null for non-member, and handles empty list', async () => {
      const p1 = makeProjectWithRelations({
        id: 'p-1',
        status: 'done',
        endDate: new Date('2020-01-01T00:00:00.000Z'),
        milestones: [],
        tasks: [
          { status: 'done', milestoneId: null },
          { status: 'todo', milestoneId: null },
          { status: 'closed', milestoneId: null },
        ],
      });
      projectFindManyMock.mockResolvedValueOnce([p1]);
      ensureForProjectsMock.mockResolvedValue(undefined);

      const res = await service.list('outsider', true);
      expect(projectFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
      expect(res[0]).toMatchObject({
        myRole: null,
        progress: 50,
        overdue: false,
      });

      projectFindManyMock.mockResolvedValueOnce([]);
      const empty = await service.list('outsider', true);
      expect(empty).toEqual([]);
      expect(ensureForProjectsMock).toHaveBeenLastCalledWith([]);
    });
  });

  describe('get', () => {
    it('throws NotFoundException when project does not exist without calling ensureForProjects', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(service.get('missing', 'u-1')).rejects.toThrow(
        new NotFoundException('项目不存在'),
      );
      expect(ensureForProjectsMock).not.toHaveBeenCalled();
    });

    it('returns detailed view with flattened members, myRole, progress, and overdue', async () => {
      const proj = makeProjectWithRelations({
        status: 'paused',
        endDate: new Date('2020-01-01T00:00:00.000Z'),
        tasks: [{ status: 'done', milestoneId: null }],
      });
      projectFindUniqueMock.mockResolvedValue(proj);
      ensureForProjectsMock.mockResolvedValue(undefined);

      const res = await service.get('p-1', 'u-1');

      expect(projectFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'p-1' },
        include: {
          members: {
            select: expect.any(Object) as unknown,
            orderBy: { createdAt: 'asc' },
          },
          milestones: { select: { id: true } },
          tasks: { select: { status: true, milestoneId: true } },
        },
      });
      expect(ensureForProjectsMock).toHaveBeenCalledWith(['p-1']);
      expect(res).toEqual({
        id: 'p-1',
        name: '智能调度平台',
        description: '核心研发项目',
        githubRepo: 'lab/scheduler',
        status: 'paused',
        startDate: proj.startDate,
        endDate: proj.endDate,
        ownerId: 'u-1',
        createdAt: proj.createdAt,
        myRole: 'owner',
        progress: 100,
        overdue: true,
        members: [
          {
            id: 'u-1',
            username: 'alice',
            email: 'alice@lab.edu',
            studentNo: '2024001',
            projectRole: 'owner',
          },
          {
            id: 'u-2',
            username: 'bob',
            email: 'bob@lab.edu',
            studentNo: null,
            projectRole: 'member',
          },
        ],
      });

      projectFindUniqueMock.mockResolvedValue(proj);
      const viewerRes = await service.get('p-1', 'view-all-admin');
      expect(viewerRes.myRole).toBeNull();
    });
  });

  describe('create', () => {
    it('creates project with owner membership, defaults description to "", preserves explicit description, and writes audit log', async () => {
      const created = makeProjectRecord({
        description: '',
        status: 'planning',
      });
      projectCreateMock.mockResolvedValueOnce(created);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.create('u-1', { name: '智能调度平台' });

      expect(projectCreateMock).toHaveBeenCalledWith({
        data: {
          name: '智能调度平台',
          description: '',
          ownerId: 'u-1',
          members: { create: { userId: 'u-1', projectRole: 'owner' } },
        },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'project.create',
        'project',
        'p-1',
        '创建了项目「智能调度平台」',
      );
      expect(res).toEqual(created);

      const withDesc = makeProjectRecord({
        id: 'p-2',
        name: '文档平台',
        description: '项目说明',
        status: 'planning',
      });
      projectCreateMock.mockResolvedValueOnce(withDesc);
      const res2 = await service.create('u-1', {
        name: '文档平台',
        description: '项目说明',
      });
      expect(projectCreateMock).toHaveBeenLastCalledWith({
        data: {
          name: '文档平台',
          description: '项目说明',
          ownerId: 'u-1',
          members: { create: { userId: 'u-1', projectRole: 'owner' } },
        },
      });
      expect(res2.description).toBe('项目说明');
    });
  });

  describe('update', () => {
    it('throws NotFoundException when project is missing', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(service.update('missing', { name: 'New' })).rejects.toThrow(
        new NotFoundException('项目不存在'),
      );
      expect(projectUpdateMock).not.toHaveBeenCalled();
    });

    it('updates project fields and does not write audit log', async () => {
      projectFindUniqueMock.mockResolvedValue(makeProjectRecord());
      const updated = makeProjectRecord({
        name: '新名称',
        endDate: null,
        githubRepo: '',
      });
      projectUpdateMock.mockResolvedValue(updated);

      const patch = { name: '新名称', endDate: null, githubRepo: '' };
      const res = await service.update('p-1', patch);

      expect(projectUpdateMock).toHaveBeenCalledWith({
        where: { id: 'p-1' },
        data: patch,
      });
      expect(auditWriteMock).not.toHaveBeenCalled();
      expect(res).toEqual(updated);
    });

    it('validates startDate/endDate range on update, allowing same-day and null clears', async () => {
      // endDate < startDate when both provided
      projectFindUniqueMock.mockResolvedValueOnce(
        makeProjectRecord({ startDate: null, endDate: null }),
      );
      await expect(
        service.update('p-1', {
          startDate: new Date('2026-06-10T00:00:00.000Z'),
          endDate: new Date('2026-06-09T00:00:00.000Z'),
        }),
      ).rejects.toThrow(new BadRequestException('结束日期不能早于开始日期'));

      // endDate < existing startDate
      projectFindUniqueMock.mockResolvedValueOnce(
        makeProjectRecord({
          startDate: new Date('2026-06-10T00:00:00.000Z'),
          endDate: new Date('2026-06-20T00:00:00.000Z'),
        }),
      );
      await expect(
        service.update('p-1', {
          endDate: new Date('2026-06-01T00:00:00.000Z'),
        }),
      ).rejects.toThrow(new BadRequestException('结束日期不能早于开始日期'));

      // startDate > existing endDate
      projectFindUniqueMock.mockResolvedValueOnce(
        makeProjectRecord({
          startDate: new Date('2026-06-10T00:00:00.000Z'),
          endDate: new Date('2026-06-20T00:00:00.000Z'),
        }),
      );
      await expect(
        service.update('p-1', {
          startDate: new Date('2026-06-25T00:00:00.000Z'),
        }),
      ).rejects.toThrow(new BadRequestException('结束日期不能早于开始日期'));
      expect(projectUpdateMock).not.toHaveBeenCalled();

      // Same-day boundary allowed
      const sameDay = new Date('2026-06-10T00:00:00.000Z');
      projectFindUniqueMock.mockResolvedValueOnce(
        makeProjectRecord({ startDate: null, endDate: null }),
      );
      projectUpdateMock.mockResolvedValueOnce(
        makeProjectRecord({ startDate: sameDay, endDate: sameDay }),
      );
      const sameDayRes = await service.update('p-1', {
        startDate: sameDay,
        endDate: sameDay,
      });
      expect(sameDayRes.startDate).toEqual(sameDay);
      expect(sameDayRes.endDate).toEqual(sameDay);

      // Clearing startDate to null is allowed
      projectFindUniqueMock.mockResolvedValueOnce(
        makeProjectRecord({
          startDate: new Date('2026-06-10T00:00:00.000Z'),
          endDate: new Date('2026-06-20T00:00:00.000Z'),
        }),
      );
      projectUpdateMock.mockResolvedValueOnce(
        makeProjectRecord({ startDate: null }),
      );
      const cleared = await service.update('p-1', { startDate: null });
      expect(cleared.startDate).toBeNull();
    });
  });

  describe('gantt', () => {
    it('throws NotFoundException when project does not exist', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(service.gantt('missing')).rejects.toThrow(
        new NotFoundException('项目不存在'),
      );
    });

    it('returns project, milestones, and tasks with progress (excluding closed) and overdue flags', async () => {
      const pastStart = new Date('2020-01-01T00:00:00.000Z');
      const pastDue = new Date('2020-01-10T00:00:00.000Z');
      const futureStart = new Date('2099-01-01T00:00:00.000Z');
      const futureDue = new Date('2099-02-01T00:00:00.000Z');
      const createdAt = new Date('2026-01-01T00:00:00.000Z');

      projectFindUniqueMock.mockResolvedValue({
        id: 'p-1',
        name: '甘特图项目',
        startDate: pastStart,
        endDate: futureDue,
        status: 'active' as ProjectStatus,
        milestones: [
          {
            id: 'm-1',
            name: 'M1',
            startDate: pastStart,
            dueDate: pastDue,
            sortOrder: 0,
          },
          {
            id: 'm-2',
            name: 'M2',
            startDate: pastStart,
            dueDate: pastDue,
            sortOrder: 1,
          },
        ],
        tasks: [
          {
            id: 't-done',
            projectId: 'p-1',
            parentId: null,
            milestoneId: 'm-1',
            title: '已完成任务',
            description: '',
            status: 'done' as TaskStatus,
            priority: 'mid',
            startDate: pastStart,
            dueDate: pastDue,
            progress: 0,
            sortOrder: 0,
            createdAt,
            assignee: { id: 'u-1', username: 'alice' },
          },
          {
            id: 't-todo',
            projectId: 'p-1',
            parentId: 't-done',
            milestoneId: 'm-1',
            title: '逾期任务',
            description: 'subtask',
            status: 'todo' as TaskStatus,
            priority: 'high',
            startDate: pastStart,
            dueDate: pastDue,
            progress: 0,
            sortOrder: 1,
            createdAt,
            assignee: null,
          },
          {
            id: 't-closed',
            projectId: 'p-1',
            parentId: null,
            milestoneId: 'm-1',
            title: '已关闭任务',
            description: '',
            status: 'closed' as TaskStatus,
            priority: 'low',
            startDate: pastStart,
            dueDate: pastDue,
            progress: 0,
            sortOrder: 2,
            createdAt,
            assignee: null,
          },
          {
            id: 't-m2-done',
            projectId: 'p-1',
            parentId: null,
            milestoneId: 'm-2',
            title: 'M2 已完成',
            description: '',
            status: 'done' as TaskStatus,
            priority: 'mid',
            startDate: futureStart,
            dueDate: futureDue,
            progress: 0,
            sortOrder: 3,
            createdAt,
            assignee: null,
          },
          {
            id: 't-future',
            projectId: 'p-1',
            parentId: null,
            milestoneId: null,
            title: '未来任务',
            description: '',
            status: 'doing' as TaskStatus,
            priority: 'urgent',
            startDate: futureStart,
            dueDate: futureDue,
            progress: 30,
            sortOrder: 4,
            createdAt,
            assignee: { id: 'u-2', username: 'bob' },
          },
        ],
      });

      const res = await service.gantt('p-1');

      expect(res.project).toEqual({
        id: 'p-1',
        name: '甘特图项目',
        startDate: pastStart,
        endDate: futureDue,
        status: 'active',
        progress: 75,
      });
      expect(res.milestones).toEqual([
        {
          id: 'm-1',
          name: 'M1',
          startDate: pastStart,
          dueDate: pastDue,
          sortOrder: 0,
          progress: 50,
          overdue: true,
          isOverdue: true,
          taskCount: 2,
        },
        {
          id: 'm-2',
          name: 'M2',
          startDate: pastStart,
          dueDate: pastDue,
          sortOrder: 1,
          progress: 100,
          overdue: false,
          isOverdue: false,
          taskCount: 1,
        },
      ]);
      expect(res.tasks).toEqual([
        expect.objectContaining({
          id: 't-done',
          progress: 100,
          overdue: false,
          isOverdue: false,
          assignee: { id: 'u-1', username: 'alice' },
        }),
        expect.objectContaining({
          id: 't-todo',
          parentId: 't-done',
          progress: 0,
          overdue: true,
          isOverdue: true,
        }),
        expect.objectContaining({
          id: 't-closed',
          progress: 0,
          overdue: false,
          isOverdue: false,
        }),
        expect.objectContaining({
          id: 't-m2-done',
          progress: 100,
          overdue: false,
          isOverdue: false,
        }),
        expect.objectContaining({
          id: 't-future',
          progress: 30,
          overdue: false,
          isOverdue: false,
        }),
      ]);
    });

    it('computes project progress directly from open tasks when no milestones exist', async () => {
      projectFindUniqueMock.mockResolvedValue({
        id: 'p-2',
        name: '无里程碑项目',
        startDate: null,
        endDate: null,
        status: 'planning' as ProjectStatus,
        milestones: [],
        tasks: [
          {
            id: 't-1',
            projectId: 'p-2',
            parentId: null,
            milestoneId: null,
            title: 'T1',
            description: '',
            status: 'done' as TaskStatus,
            priority: 'mid',
            startDate: null,
            dueDate: null,
            progress: 0,
            sortOrder: 0,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            assignee: null,
          },
          {
            id: 't-2',
            projectId: 'p-2',
            parentId: null,
            milestoneId: null,
            title: 'T2',
            description: '',
            status: 'todo' as TaskStatus,
            priority: 'mid',
            startDate: null,
            dueDate: null,
            progress: 0,
            sortOrder: 1,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            assignee: null,
          },
          {
            id: 't-3',
            projectId: 'p-2',
            parentId: null,
            milestoneId: null,
            title: 'T3',
            description: '',
            status: 'closed' as TaskStatus,
            priority: 'mid',
            startDate: null,
            dueDate: null,
            progress: 0,
            sortOrder: 2,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            assignee: null,
          },
        ],
      });

      const res = await service.gantt('p-2');
      expect(res.project.progress).toBe(50);
      expect(res.milestones).toEqual([]);
      expect(res.tasks).toHaveLength(3);
    });
  });

  describe('changeStatus and assertProjectTransition', () => {
    it('throws NotFoundException when project is missing', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.changeStatus('missing', 'active', 'u-1'),
      ).rejects.toThrow(new NotFoundException('项目不存在'));
    });

    it.each<[ProjectStatus, ProjectStatus, string]>([
      [
        'planning',
        'active',
        '将项目「智能调度平台」从「筹备中」改为「进行中」',
      ],
      [
        'planning',
        'archived',
        '将项目「智能调度平台」从「筹备中」改为「已归档」',
      ],
      ['active', 'paused', '将项目「智能调度平台」从「进行中」改为「暂停」'],
      ['active', 'done', '将项目「智能调度平台」从「进行中」改为「已完成」'],
      ['paused', 'active', '将项目「智能调度平台」从「暂停」改为「进行中」'],
      ['done', 'archived', '将项目「智能调度平台」从「已完成」改为「已归档」'],
    ])(
      'transitions %s -> %s and writes audit log',
      async (from, to, expectedSummary) => {
        projectFindUniqueMock.mockResolvedValue(
          makeProjectRecord({ status: from }),
        );
        projectUpdateMock.mockResolvedValue(makeProjectRecord({ status: to }));
        auditWriteMock.mockResolvedValue(undefined);

        const res = await service.changeStatus('p-1', to, 'u-1');

        expect(projectUpdateMock).toHaveBeenCalledWith({
          where: { id: 'p-1' },
          data: { status: to },
        });
        expect(auditWriteMock).toHaveBeenCalledWith(
          'u-1',
          'project.status',
          'project',
          'p-1',
          expectedSummary,
        );
        expect(res.status).toBe(to);
      },
    );

    it('rejects invalid transitions including self-transitions and any transition out of archived', async () => {
      expect(() => assertProjectTransition('planning', 'done')).toThrow(
        new BadRequestException('「筹备中」只能流转到：进行中、已归档'),
      );
      expect(() => assertProjectTransition('active', 'archived')).toThrow(
        new BadRequestException('「进行中」只能流转到：暂停、已完成'),
      );
      expect(() => assertProjectTransition('paused', 'done')).toThrow(
        new BadRequestException('「暂停」只能流转到：进行中'),
      );
      expect(() => assertProjectTransition('done', 'active')).toThrow(
        new BadRequestException('「已完成」只能流转到：已归档'),
      );
      expect(() => assertProjectTransition('archived', 'active')).toThrow(
        new BadRequestException('「已归档」的项目不能再变更状态'),
      );

      projectFindUniqueMock.mockResolvedValue(
        makeProjectRecord({ status: 'active' }),
      );
      await expect(
        service.changeStatus('p-1', 'active', 'u-1'),
      ).rejects.toThrow(BadRequestException);
      expect(projectUpdateMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });
  });

  describe('addMember', () => {
    it('throws NotFoundException when project is missing or target user is missing/disabled', async () => {
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.addMember('missing', 'u-2', 'member', 'u-1'),
      ).rejects.toThrow(new NotFoundException('项目不存在'));

      projectFindUniqueMock.mockResolvedValueOnce(makeProjectRecord());
      userFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.addMember('p-1', 'u-missing', 'member', 'u-1'),
      ).rejects.toThrow(new NotFoundException('用户不存在或已停用'));

      projectFindUniqueMock.mockResolvedValueOnce(makeProjectRecord());
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-2',
        status: 'disabled',
        username: 'bob',
      });
      await expect(
        service.addMember('p-1', 'u-2', 'member', 'u-1'),
      ).rejects.toThrow(new NotFoundException('用户不存在或已停用'));
    });

    it('adds member and writes audit log with localized role label', async () => {
      projectFindUniqueMock.mockResolvedValue(makeProjectRecord());
      userFindUniqueMock.mockResolvedValue({
        id: 'u-2',
        status: 'active',
        username: 'bob',
      });
      const createdMember = {
        projectRole: 'viewer' as ProjectRole,
        user: {
          id: 'u-2',
          username: 'bob',
          email: 'bob@lab.edu',
          studentNo: null,
        },
      };
      memberCreateMock.mockResolvedValue(createdMember);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.addMember('p-1', 'u-2', 'viewer', 'u-1');

      expect(memberCreateMock).toHaveBeenCalledWith({
        data: { projectId: 'p-1', userId: 'u-2', projectRole: 'viewer' },
        select: expect.any(Object) as unknown,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'member.add',
        'project',
        'p-1',
        '将 bob 加入项目「智能调度平台」，角色为观察者',
      );
      expect(res).toEqual(createdMember);

      const createdOwner = {
        projectRole: 'owner' as ProjectRole,
        user: {
          id: 'u-3',
          username: 'carol',
          email: 'carol@lab.edu',
          studentNo: null,
        },
      };
      userFindUniqueMock.mockResolvedValueOnce({
        id: 'u-3',
        status: 'active',
        username: 'carol',
      });
      memberCreateMock.mockResolvedValueOnce(createdOwner);
      await service.addMember('p-1', 'u-3', 'owner', 'u-1');
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-1',
        'member.add',
        'project',
        'p-1',
        '将 carol 加入项目「智能调度平台」，角色为负责人',
      );
    });

    it('maps Prisma P2002 duplicate member error to BadRequestException and rethrows other errors', async () => {
      projectFindUniqueMock.mockResolvedValue(makeProjectRecord());
      userFindUniqueMock.mockResolvedValue({
        id: 'u-2',
        status: 'active',
        username: 'bob',
      });

      memberCreateMock.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Duplicate', {
          code: 'P2002',
          clientVersion: '6.19.3',
        }),
      );
      await expect(
        service.addMember('p-1', 'u-2', 'member', 'u-1'),
      ).rejects.toThrow(new BadRequestException('该用户已是项目成员'));

      const dbErr = new Error('db connection lost');
      memberCreateMock.mockRejectedValueOnce(dbErr);
      await expect(
        service.addMember('p-1', 'u-2', 'member', 'u-1'),
      ).rejects.toThrow(dbErr);
    });
  });

  describe('updateMember', () => {
    it('throws NotFoundException when project or membership does not exist', async () => {
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.updateMember('missing', 'u-2', 'owner', 'u-1'),
      ).rejects.toThrow(new NotFoundException('项目不存在'));

      projectFindUniqueMock.mockResolvedValueOnce(makeProjectRecord());
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.updateMember('p-1', 'u-2', 'owner', 'u-1'),
      ).rejects.toThrow(new NotFoundException('该用户不是项目成员'));
    });

    it('blocks demoting the last owner, allows demoting when >=2 owners, and allows owner->owner or member->viewer', async () => {
      projectFindUniqueMock.mockResolvedValue(makeProjectRecord());
      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-1',
        projectRole: 'owner',
      });
      memberCountMock.mockResolvedValueOnce(1);

      await expect(
        service.updateMember('p-1', 'u-1', 'member', 'u-1'),
      ).rejects.toThrow(new BadRequestException('项目至少要保留一名负责人'));
      expect(memberUpdateMock).not.toHaveBeenCalled();

      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-1',
        projectRole: 'owner',
      });
      memberCountMock.mockResolvedValueOnce(2);
      memberUpdateMock.mockResolvedValueOnce({
        projectRole: 'member',
        user: { id: 'u-1', username: 'alice', email: 'a', studentNo: null },
      });
      auditWriteMock.mockResolvedValue(undefined);

      await service.updateMember('p-1', 'u-1', 'member', 'u-2');
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-2',
        'member.update',
        'project',
        'p-1',
        '将项目「智能调度平台」中 alice 的角色改为成员',
      );

      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-1',
        projectRole: 'owner',
      });
      memberUpdateMock.mockResolvedValueOnce({
        projectRole: 'owner',
        user: { id: 'u-1', username: 'alice', email: 'a', studentNo: null },
      });
      await service.updateMember('p-1', 'u-1', 'owner', 'u-1');
      expect(memberCountMock).toHaveBeenCalledTimes(2);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-1',
        'member.update',
        'project',
        'p-1',
        '将项目「智能调度平台」中 alice 的角色改为负责人',
      );

      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-2',
        projectRole: 'member',
      });
      memberUpdateMock.mockResolvedValueOnce({
        projectRole: 'viewer',
        user: { id: 'u-2', username: 'bob', email: 'b', studentNo: null },
      });
      await expect(
        service.updateMember('p-1', 'u-2', 'viewer', 'u-1'),
      ).resolves.toMatchObject({ projectRole: 'viewer' });
      expect(memberCountMock).toHaveBeenCalledTimes(2);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-1',
        'member.update',
        'project',
        'p-1',
        '将项目「智能调度平台」中 bob 的角色改为观察者',
      );
    });
  });

  describe('removeMember', () => {
    it('throws NotFoundException when project or membership does not exist', async () => {
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.removeMember('missing', 'u-2', 'u-1'),
      ).rejects.toThrow(new NotFoundException('项目不存在'));

      projectFindUniqueMock.mockResolvedValueOnce(makeProjectRecord());
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.removeMember('p-1', 'u-2', 'u-1')).rejects.toThrow(
        new NotFoundException('该用户不是项目成员'),
      );
    });

    it('blocks removing the last owner and removes non-last owner or member with audit fallback', async () => {
      projectFindUniqueMock.mockResolvedValue(makeProjectRecord());
      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-1',
        projectRole: 'owner',
      });
      memberCountMock.mockResolvedValueOnce(1);

      await expect(service.removeMember('p-1', 'u-1', 'u-1')).rejects.toThrow(
        new BadRequestException('项目至少要保留一名负责人'),
      );
      expect(memberDeleteMock).not.toHaveBeenCalled();

      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-2',
        projectRole: 'member',
      });
      userFindUniqueMock.mockResolvedValueOnce({ username: 'bob' });
      memberDeleteMock.mockResolvedValueOnce({});
      auditWriteMock.mockResolvedValue(undefined);

      await expect(service.removeMember('p-1', 'u-2', 'u-1')).resolves.toEqual({
        ok: true,
      });
      expect(memberDeleteMock).toHaveBeenCalledWith({
        where: { projectId_userId: { projectId: 'p-1', userId: 'u-2' } },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'member.remove',
        'project',
        'p-1',
        '将 bob 移出项目「智能调度平台」',
      );

      memberFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        userId: 'u-3',
        projectRole: 'owner',
      });
      memberCountMock.mockResolvedValueOnce(2);
      userFindUniqueMock.mockResolvedValueOnce(null);
      memberDeleteMock.mockResolvedValueOnce({});

      await expect(service.removeMember('p-1', 'u-3', 'u-1')).resolves.toEqual({
        ok: true,
      });
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-1',
        'member.remove',
        'project',
        'p-1',
        '将 用户 移出项目「智能调度平台」',
      );
    });
  });
});
