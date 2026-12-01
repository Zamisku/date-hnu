import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ApprovalAssigneeStatus,
  ApprovalStatus,
  ApprovalStepMode,
  ApprovalStepStatus,
  ApprovalType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  NotificationsService,
  type NotifyInput,
} from '../notifications/notifications.service';
import { APPROVAL_TYPE_LABEL, ApprovalsService } from './approvals.service';

const approvalInclude = {
  applicant: { select: { id: true, username: true } },
  approver: { select: { id: true, username: true } },
  steps: {
    orderBy: { stepOrder: 'asc' },
    include: {
      assignees: {
        orderBy: { createdAt: 'asc' },
        include: {
          user: { select: { id: true, username: true } },
          delegatedFrom: { select: { id: true, username: true } },
        },
      },
    },
  },
  actionLogs: {
    orderBy: { createdAt: 'asc' },
    include: {
      actor: { select: { id: true, username: true } },
    },
  },
};

const reviewerWhere = {
  status: 'active',
  roles: {
    some: {
      role: {
        permissions: { some: { permission: { code: 'approval.review' } } },
      },
    },
  },
};

interface MockAssignee {
  id: string;
  stepId: string;
  userId: string;
  delegatedFromId: string | null;
  delegatedFrom: { id: string; username: string } | null;
  status: ApprovalAssigneeStatus;
  comment: string;
  decidedAt: Date | null;
  createdAt: Date;
  user: { id: string; username: string };
}

interface MockStep {
  id: string;
  approvalId: string;
  stepOrder: number;
  name: string;
  mode: ApprovalStepMode;
  status: ApprovalStepStatus;
  createdAt: Date;
  assignees: MockAssignee[];
}

interface MockActionLog {
  id: string;
  approvalId: string;
  stepId: string | null;
  actorId: string;
  action: string;
  comment: string;
  meta: string;
  createdAt: Date;
  actor: { id: string; username: string };
}

function makeAssignee(
  overrides: Partial<MockAssignee> & { userId?: string } = {},
): MockAssignee {
  const userId = overrides.userId ?? 'u-approver';
  return {
    id: overrides.id ?? `asg-${userId}`,
    stepId: overrides.stepId ?? 'step-1',
    userId,
    delegatedFromId: overrides.delegatedFromId ?? null,
    delegatedFrom: overrides.delegatedFrom ?? null,
    status: overrides.status ?? 'pending',
    comment: overrides.comment ?? '',
    decidedAt: overrides.decidedAt ?? null,
    createdAt: overrides.createdAt ?? new Date('2026-06-14T10:00:00.000Z'),
    user: overrides.user ?? { id: userId, username: `user_${userId}` },
  };
}

function makeStep(overrides: Partial<MockStep> = {}): MockStep {
  const id = overrides.id ?? 'step-1';
  return {
    id,
    approvalId: overrides.approvalId ?? 'ap-1',
    stepOrder: overrides.stepOrder ?? 1,
    name: overrides.name ?? '审批',
    mode: overrides.mode ?? 'single',
    status: overrides.status ?? 'pending',
    createdAt: overrides.createdAt ?? new Date('2026-06-14T10:00:00.000Z'),
    assignees: overrides.assignees ?? [
      makeAssignee({
        stepId: id,
        userId: 'u-approver',
        user: { id: 'u-approver', username: 'prof_wang' },
      }),
    ],
  };
}

function makeApprovalRow(
  overrides: Partial<{
    id: string;
    type: ApprovalType;
    title: string;
    content: string;
    startDate: Date | null;
    endDate: Date | null;
    status: ApprovalStatus;
    applicantId: string;
    approverId: string | null;
    currentStepOrder: number;
    comment: string;
    decidedAt: Date | null;
    createdAt: Date;
    steps: MockStep[];
    actionLogs: MockActionLog[];
  }> = {},
) {
  const applicantId = overrides.applicantId ?? 'u-applicant';
  const approverId =
    overrides.approverId !== undefined ? overrides.approverId : 'u-approver';
  return {
    id: overrides.id ?? 'ap-1',
    type: overrides.type ?? 'leave',
    title: overrides.title ?? '请假申请',
    content: overrides.content ?? '家里有事',
    startDate: overrides.startDate ?? new Date('2026-06-15T00:00:00.000Z'),
    endDate: overrides.endDate ?? new Date('2026-06-16T00:00:00.000Z'),
    status: overrides.status ?? 'pending',
    applicantId,
    approverId,
    currentStepOrder: overrides.currentStepOrder ?? 1,
    comment: overrides.comment ?? '',
    decidedAt: overrides.decidedAt ?? null,
    createdAt: overrides.createdAt ?? new Date('2026-06-14T10:00:00.000Z'),
    applicant: { id: applicantId, username: 'alice' },
    approver: approverId ? { id: approverId, username: 'prof_wang' } : null,
    steps: overrides.steps ?? [
      makeStep({
        approvalId: overrides.id ?? 'ap-1',
        assignees: [
          makeAssignee({
            userId: approverId ?? 'u-approver',
            user: { id: approverId ?? 'u-approver', username: 'prof_wang' },
          }),
        ],
      }),
    ],
    actionLogs: overrides.actionLogs ?? [],
  };
}

describe('ApprovalsService', () => {
  let service: ApprovalsService;

  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userRoleFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;

  let approvalFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let approvalFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalFindUniqueOrThrowMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalUpdateManyMock: jest.Mock<Promise<{ count: number }>, [unknown]>;

  let stepFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let stepCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let stepUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let stepUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;

  let assigneeCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let assigneeCreateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let assigneeUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let assigneeUpdateManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let assigneeCountMock: jest.Mock<Promise<number>, [unknown]>;

  let actionLogCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let queryRawMock: jest.Mock<Promise<unknown>, unknown[]>;
  let transactionMock: jest.Mock;

  let notifyMock: jest.Mock<Promise<void>, [NotifyInput[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    userFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    userFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    userRoleFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();

    approvalFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    approvalFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalFindUniqueOrThrowMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalUpdateManyMock = jest
      .fn<Promise<{ count: number }>, [unknown]>()
      .mockResolvedValue({ count: 1 });

    stepFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    stepCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    stepUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    stepUpdateManyMock = jest
      .fn<Promise<unknown>, [unknown]>()
      .mockResolvedValue({ count: 1 });

    assigneeCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    assigneeCreateManyMock = jest.fn<Promise<unknown>, [unknown]>();
    assigneeUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    assigneeUpdateManyMock = jest
      .fn<Promise<unknown>, [unknown]>()
      .mockResolvedValue({ count: 1 });
    assigneeCountMock = jest.fn<Promise<number>, [unknown]>();

    actionLogCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    queryRawMock = jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue([]);

    notifyMock = jest.fn<Promise<void>, [NotifyInput[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const txClient = {
      $queryRaw: queryRawMock,
      approval: {
        findMany: approvalFindManyMock,
        findUnique: approvalFindUniqueMock,
        findUniqueOrThrow: approvalFindUniqueOrThrowMock,
        create: approvalCreateMock,
        update: approvalUpdateMock,
        updateMany: approvalUpdateManyMock,
      },
      approvalStep: {
        findFirst: stepFindFirstMock,
        create: stepCreateMock,
        update: stepUpdateMock,
        updateMany: stepUpdateManyMock,
      },
      approvalAssignee: {
        create: assigneeCreateMock,
        createMany: assigneeCreateManyMock,
        update: assigneeUpdateMock,
        updateMany: assigneeUpdateManyMock,
        count: assigneeCountMock,
      },
      approvalActionLog: {
        create: actionLogCreateMock,
      },
    };

    const prismaMock = {
      user: {
        findMany: userFindManyMock,
        findFirst: userFindFirstMock,
      },
      userRole: {
        findFirst: userRoleFindFirstMock,
      },
      ...txClient,
      $transaction: (transactionMock = jest.fn(
        (cb: (tx: typeof txClient) => unknown) => cb(txClient),
      )),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ApprovalsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: { notify: notifyMock } },
        { provide: AuditService, useValue: { write: auditWriteMock } },
      ],
    }).compile();

    service = moduleRef.get(ApprovalsService);
  });

  describe('approvers', () => {
    it('queries active reviewers excluding current user and returns rows directly', async () => {
      const rows = [
        {
          id: 'u-prof',
          username: 'prof_wang',
          department: { name: '计算机系' },
        },
      ];
      userFindManyMock.mockResolvedValue(rows);

      await expect(service.approvers('u-1')).resolves.toEqual(rows);
      expect(userFindManyMock).toHaveBeenCalledWith({
        where: { ...reviewerWhere, id: { not: 'u-1' } },
        select: {
          id: true,
          username: true,
          department: { select: { name: true } },
        },
        orderBy: { username: 'asc' },
      });
    });
  });

  describe('list', () => {
    it('throws BadRequestException for invalid scope without querying Prisma', async () => {
      await expect(service.list('u-1', 'bad')).rejects.toThrow(
        new BadRequestException('scope 只能是 mine、inbox 或 all'),
      );
      await expect(service.list('u-1', '')).rejects.toThrow(
        new BadRequestException('scope 只能是 mine、inbox 或 all'),
      );
      expect(approvalFindManyMock).not.toHaveBeenCalled();
    });

    it('lists mine, inbox (active pending step & pending assignee only), and all (admin vs participant)', async () => {
      const row = makeApprovalRow();
      approvalFindManyMock.mockResolvedValue([row]);

      const mineRes = await service.list('u-applicant', 'mine');
      expect(approvalFindManyMock).toHaveBeenLastCalledWith({
        where: { applicantId: 'u-applicant' },
        include: approvalInclude,
        orderBy: { createdAt: 'desc' },
      });
      expect(mineRes[0]).not.toHaveProperty('applicantId');
      expect(mineRes[0]).not.toHaveProperty('approverId');
      expect(mineRes[0].steps).toHaveLength(1);
      expect(mineRes[0].currentStepOrder).toBe(1);

      await service.list('u-approver', 'inbox');
      expect(approvalFindManyMock).toHaveBeenLastCalledWith({
        where: {
          status: 'pending',
          OR: [
            {
              steps: {
                some: {
                  status: 'pending',
                  assignees: {
                    some: { userId: 'u-approver', status: 'pending' },
                  },
                },
              },
            },
            {
              approverId: 'u-approver',
              steps: { none: {} },
            },
          ],
        },
        include: approvalInclude,
        orderBy: { createdAt: 'desc' },
      });

      userRoleFindFirstMock.mockResolvedValueOnce(null);
      await service.list('u-user', 'all');
      expect(approvalFindManyMock).toHaveBeenLastCalledWith({
        where: {
          OR: [
            { applicantId: 'u-user' },
            { approverId: 'u-user' },
            { steps: { some: { assignees: { some: { userId: 'u-user' } } } } },
          ],
        },
        include: approvalInclude,
        orderBy: { createdAt: 'desc' },
      });

      userRoleFindFirstMock.mockResolvedValueOnce({ roleId: 'r-admin' });
      await service.list('u-admin', 'all');
      expect(approvalFindManyMock).toHaveBeenLastCalledWith({
        where: {},
        include: approvalInclude,
        orderBy: { createdAt: 'desc' },
      });
    });
  });

  describe('get', () => {
    it('throws 404 when missing and 403 for unrelated non-admin user', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.get('ap-missing', 'u-1')).rejects.toThrow(
        new NotFoundException('申请不存在'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      await expect(service.get('ap-1', 'u-outsider')).rejects.toThrow(
        new ForbiddenException('无权查看这张申请'),
      );
    });

    it('allows viewing by applicant, any step assignee, approverId, or admin', async () => {
      const row = makeApprovalRow({
        steps: [
          makeStep({
            id: 's1',
            stepOrder: 1,
            assignees: [makeAssignee({ userId: 'u-step1' })],
          }),
          makeStep({
            id: 's2',
            stepOrder: 2,
            status: 'waiting',
            assignees: [makeAssignee({ userId: 'u-step2', stepId: 's2' })],
          }),
        ],
      });
      approvalFindUniqueMock.mockResolvedValue(row);

      await expect(service.get('ap-1', 'u-applicant')).resolves.toMatchObject({
        id: 'ap-1',
      });
      await expect(service.get('ap-1', 'u-step2')).resolves.toMatchObject({
        id: 'ap-1',
      });
      expect(userRoleFindFirstMock).not.toHaveBeenCalled();

      userRoleFindFirstMock.mockResolvedValueOnce({ roleId: 'r-admin' });
      await expect(service.get('ap-1', 'u-admin')).resolves.toMatchObject({
        id: 'ap-1',
      });
    });
  });

  describe('create', () => {
    it('rejects blank title, invalid dates, missing approver/steps, empty steps, self-approval, and non-reviewers (400)', async () => {
      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '   ',
          approverId: 'u-2',
        }),
      ).rejects.toThrow(new BadRequestException('请填写标题'));

      await expect(
        service.create('u-1', {
          type: 'trip',
          title: '出差',
          startDate: new Date('2026-06-15T00:00:00.000Z'),
          endDate: new Date('2026-06-14T23:59:59.000Z'),
          approverId: 'u-2',
        }),
      ).rejects.toThrow(new BadRequestException('结束日期不能早于开始日期'));

      await expect(
        service.create('u-1', { type: 'leave', title: '无审批人' }),
      ).rejects.toThrow(new BadRequestException('请指定审批人或审批流程'));

      await expect(
        service.create('u-1', { type: 'leave', title: '空步骤', steps: [] }),
      ).rejects.toThrow(new BadRequestException('请至少配置一个审批节点'));

      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '空审批人',
          steps: [{ mode: 'single', approverIds: [] }],
        }),
      ).rejects.toThrow(
        new BadRequestException('每个审批节点至少需要一名审批人'),
      );

      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '自批',
          approverId: 'u-1',
        }),
      ).rejects.toThrow(new BadRequestException('不能把申请交给自己'));

      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '多级自批',
          steps: [
            { mode: 'single', approverIds: ['u-2'] },
            { mode: 'countersign', approverIds: ['u-3', 'u-1'] },
          ],
        }),
      ).rejects.toThrow(new BadRequestException('不能把申请交给自己'));

      expect(userFindManyMock).not.toHaveBeenCalled();

      userFindManyMock.mockResolvedValueOnce([{ id: 'u-2', username: 't1' }]);
      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '含非审批人',
          steps: [{ mode: 'countersign', approverIds: ['u-2', 'u-member'] }],
        }),
      ).rejects.toThrow(
        new BadRequestException('请选择在职的教师或实验室管理员'),
      );
      expect(approvalCreateMock).not.toHaveBeenCalled();
    });

    it('creates legacy 1-step approval with normalized step, submit log, notification, and audit across all ApprovalTypes', async () => {
      expect(APPROVAL_TYPE_LABEL).toEqual({
        leave: '请假',
        trip: '出差',
        expense: '报销',
        purchase: '采购',
        seal: '用印',
        borrow: '设备借用',
      });

      const start = new Date('2026-06-15T20:00:00.000Z');
      const end = new Date('2026-06-15T01:00:00.000Z');
      const created = makeApprovalRow({
        id: 'ap-new',
        type: 'borrow',
        title: '借用示波器',
        content: '',
        startDate: start,
        endDate: end,
        applicantId: 'u-1',
        approverId: 'u-prof',
      });
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-prof', username: 'prof_wang' },
      ]);
      approvalCreateMock.mockResolvedValueOnce(created);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.create('u-1', {
        type: 'borrow',
        title: '  借用示波器  ',
        startDate: start,
        endDate: end,
        approverId: 'u-prof',
      });

      expect(approvalCreateMock).toHaveBeenCalledWith({
        data: {
          type: 'borrow',
          title: '借用示波器',
          content: '',
          startDate: start,
          endDate: end,
          applicantId: 'u-1',
          approverId: 'u-prof',
          currentStepOrder: 1,
          steps: {
            create: [
              {
                stepOrder: 1,
                name: '',
                mode: 'single',
                status: 'pending',
                assignees: {
                  create: [{ userId: 'u-prof', status: 'pending' }],
                },
              },
            ],
          },
          actionLogs: {
            create: {
              actorId: 'u-1',
              action: 'submit',
              comment: '',
              meta: JSON.stringify({ stepCount: 1 }),
            },
          },
        },
        include: approvalInclude,
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-prof',
          type: 'approval.pending',
          title: '待审批：设备借用「借用示波器」',
          link: '/approvals?id=ap-new',
          targetKey: 'ap-new',
        },
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'approval.create',
        'approval',
        'ap-new',
        '提交了设备借用「借用示波器」，审批人 prof_wang',
      );
      expect(res.id).toBe('ap-new');
    });

    it('creates multi-level approval, deduplicates per-step approverIds, notifies ONLY Step 1 assignees', async () => {
      const created = makeApprovalRow({
        id: 'ap-multi',
        type: 'purchase',
        title: '采购服务器',
        applicantId: 'u-1',
        approverId: 'u-t1',
      });
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-t1', username: 'teacher1' },
        { id: 'u-t2', username: 'teacher2' },
        { id: 'u-adm', username: 'lab_admin' },
      ]);
      approvalCreateMock.mockResolvedValueOnce(created);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.create('u-1', {
        type: 'purchase',
        title: '采购服务器',
        content: '  GPU节点  ',
        steps: [
          {
            name: ' 导师会签 ',
            mode: 'countersign',
            approverIds: ['u-t1', 'u-t2', 'u-t1'],
          },
          {
            name: '终审',
            mode: 'single',
            approverIds: ['u-adm'],
          },
        ],
      });

      expect(approvalCreateMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          approverId: 'u-t1',
          currentStepOrder: 1,
          steps: {
            create: [
              {
                stepOrder: 1,
                name: '导师会签',
                mode: 'countersign',
                status: 'pending',
                assignees: {
                  create: [
                    { userId: 'u-t1', status: 'pending' },
                    { userId: 'u-t2', status: 'pending' },
                  ],
                },
              },
              {
                stepOrder: 2,
                name: '终审',
                mode: 'single',
                status: 'waiting',
                assignees: {
                  create: [{ userId: 'u-adm', status: 'pending' }],
                },
              },
            ],
          },
        }) as unknown,
        include: approvalInclude,
      });
      expect(notifyMock).toHaveBeenCalledWith([
        expect.objectContaining({ userId: 'u-t1', type: 'approval.pending' }),
        expect.objectContaining({ userId: 'u-t2', type: 'approval.pending' }),
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'approval.create',
        'approval',
        'ap-multi',
        '提交了采购「采购服务器」（共 2 级审批，首级审批人 teacher1、teacher2）',
      );
    });
  });

  describe('approve', () => {
    it('enforces 404 -> 400 terminal -> 403 non-active assignee / delegated-away ordering', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.approve('ap-missing', 'u-1')).rejects.toThrow(
        new NotFoundException('申请不存在'),
      );

      for (const status of ['approved', 'rejected', 'cancelled'] as const) {
        approvalFindUniqueMock.mockResolvedValueOnce(
          makeApprovalRow({ status }),
        );
        await expect(service.approve('ap-1', 'u-other')).rejects.toThrow(
          new BadRequestException('这张申请已经结束'),
        );
      }

      approvalFindUniqueMock.mockResolvedValueOnce(
        makeApprovalRow({
          steps: [
            makeStep({
              id: 's1',
              status: 'pending',
              assignees: [
                makeAssignee({ userId: 'u-old', status: 'delegated' }),
                makeAssignee({ userId: 'u-new', status: 'pending' }),
              ],
            }),
            makeStep({
              id: 's2',
              stepOrder: 2,
              status: 'waiting',
              assignees: [makeAssignee({ userId: 'u-step2', stepId: 's2' })],
            }),
          ],
        }),
      );
      await expect(service.approve('ap-1', 'u-old')).rejects.toThrow(
        new ForbiddenException('只有当前节点的待审批人可以处理'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(
        makeApprovalRow({
          steps: [
            makeStep({
              id: 's1',
              status: 'pending',
              assignees: [makeAssignee({ userId: 'u-t1' })],
            }),
            makeStep({
              id: 's2',
              stepOrder: 2,
              status: 'waiting',
              assignees: [makeAssignee({ userId: 'u-step2', stepId: 's2' })],
            }),
          ],
        }),
      );
      await expect(service.approve('ap-1', 'u-step2')).rejects.toThrow(
        new ForbiddenException('只有当前节点的待审批人可以处理'),
      );
    });

    it('advances sequential multi-level approval from Step 1 to Step 2 and notifies Step 2 assignees', async () => {
      const pending = makeApprovalRow({
        type: 'purchase',
        title: '买显卡',
        steps: [
          makeStep({
            id: 's1',
            stepOrder: 1,
            mode: 'single',
            status: 'pending',
            assignees: [
              makeAssignee({ id: 'a1', stepId: 's1', userId: 'u-t1' }),
            ],
          }),
          makeStep({
            id: 's2',
            stepOrder: 2,
            mode: 'single',
            status: 'waiting',
            assignees: [
              makeAssignee({ id: 'a2', stepId: 's2', userId: 'u-adm' }),
            ],
          }),
        ],
      });
      const afterStep1 = makeApprovalRow({
        type: 'purchase',
        title: '买显卡',
        status: 'pending',
        currentStepOrder: 2,
        approverId: 'u-adm',
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      stepFindFirstMock.mockResolvedValueOnce({
        id: 's2',
        stepOrder: 2,
        assignees: [{ userId: 'u-adm' }],
      });
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(afterStep1);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.approve('ap-1', 'u-t1', '  一级通过  ');

      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'a1', status: 'pending' },
        data: {
          status: 'approved',
          comment: '一级通过',
          decidedAt: expect.any(Date) as unknown,
        },
      });
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { status: 'approved' },
      });
      expect(stepUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 's2', status: 'waiting' },
        data: { status: 'pending' },
      });
      expect(queryRawMock).toHaveBeenCalled();
      const lockSql = (queryRawMock.mock.calls[0]?.[0] as string[]).join('');
      expect(lockSql).toContain('FOR UPDATE');
      expect(lockSql).toContain('approvals');
      expect(lockSql).toContain('WHERE id =');
      expect(lockSql).not.toContain('AS uuid');
      expect(queryRawMock.mock.calls[0]?.[1]).toBe('ap-1');
      expect(approvalUpdateMock).toHaveBeenCalledWith({
        where: { id: 'ap-1' },
        data: {
          currentStepOrder: 2,
          approverId: 'u-adm',
          comment: '一级通过',
        },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-adm',
          type: 'approval.pending',
          title: '待审批：采购「买显卡」',
          link: '/approvals?id=ap-1',
          targetKey: 'ap-1:step:s2',
        },
      ]);
      expect(res.status).toBe('pending');
      expect(res.currentStepOrder).toBe(2);
    });

    it('handles or_sign approve by skipping sibling pending assignees and finalizing approval', async () => {
      const pending = makeApprovalRow({
        steps: [
          makeStep({
            id: 's1',
            mode: 'or_sign',
            status: 'pending',
            assignees: [
              makeAssignee({ id: 'a1', stepId: 's1', userId: 'u-t1' }),
              makeAssignee({ id: 'a2', stepId: 's1', userId: 'u-t2' }),
            ],
          }),
        ],
      });
      const finalRow = makeApprovalRow({
        status: 'approved',
        decidedAt: new Date(),
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      stepFindFirstMock.mockResolvedValueOnce(null);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(finalRow);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.approve('ap-1', 'u-t1', '或签通过');

      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { stepId: 's1', id: { not: 'a1' }, status: 'pending' },
        data: { status: 'skipped', decidedAt: expect.any(Date) as unknown },
      });
      expect(approvalUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'ap-1', status: 'pending' },
        data: {
          status: 'approved',
          comment: '或签通过',
          decidedAt: expect.any(Date) as unknown,
        },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        expect.objectContaining({
          userId: 'u-applicant',
          type: 'approval.approved',
        }),
      ]);
      expect(res.status).toBe('approved');
    });

    it('handles countersign: stays pending while another pending assignee exists, completes when remainingPending === 0', async () => {
      const pending = makeApprovalRow({
        steps: [
          makeStep({
            id: 's1',
            mode: 'countersign',
            status: 'pending',
            assignees: [
              makeAssignee({
                id: 'a0',
                stepId: 's1',
                userId: 'u-orig',
                status: 'delegated',
              }),
              makeAssignee({
                id: 'a1',
                stepId: 's1',
                userId: 'u-t1',
                status: 'pending',
              }),
              makeAssignee({
                id: 'a2',
                stepId: 's1',
                userId: 'u-t2',
                status: 'pending',
              }),
            ],
          }),
        ],
      });

      // 1st co-signer approves: 1 still pending -> stays pending
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      assigneeCountMock.mockResolvedValueOnce(1);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const mid = await service.approve('ap-1', 'u-t1', 'co1');
      expect(mid.status).toBe('pending');
      expect(stepUpdateMock).not.toHaveBeenCalled();
      expect(approvalUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();

      // 2nd co-signer approves: 0 pending (ignoring delegated row!) -> approved
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      assigneeCountMock.mockResolvedValueOnce(0);
      stepFindFirstMock.mockResolvedValueOnce(null);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(
        makeApprovalRow({ status: 'approved', decidedAt: new Date() }),
      );
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const done = await service.approve('ap-1', 'u-t2', 'co2');
      expect(done.status).toBe('approved');
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { status: 'approved' },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        expect.objectContaining({
          userId: 'u-applicant',
          type: 'approval.approved',
        }),
      ]);
    });

    it('supports legacy step-less approval row fallback and skips self-notification', async () => {
      const legacySelf = makeApprovalRow({
        applicantId: 'u-same',
        approverId: 'u-same',
        steps: [],
      });
      approvalFindUniqueMock.mockResolvedValueOnce(legacySelf);
      await expect(service.approve('ap-1', 'u-other')).rejects.toThrow(
        new ForbiddenException('只有指定的审批人可以处理'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(legacySelf);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce({
        ...legacySelf,
        status: 'approved',
        decidedAt: new Date(),
      });
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.approve('ap-1', 'u-same', 'ok');
      expect(res.status).toBe('approved');
      expect(approvalUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'ap-1', status: 'pending' },
        data: {
          status: 'approved',
          comment: 'ok',
          decidedAt: expect.any(Date) as unknown,
        },
      });
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('serializes with FOR UPDATE and rejects a lost assignee claim or a waiting-step race', async () => {
      const pending = makeApprovalRow({
        steps: [
          makeStep({
            id: 's1',
            mode: 'single',
            status: 'pending',
            assignees: [
              makeAssignee({ id: 'a1', stepId: 's1', userId: 'u-t1' }),
            ],
          }),
          makeStep({
            id: 's2',
            stepOrder: 2,
            status: 'waiting',
            assignees: [
              makeAssignee({ id: 'a2', stepId: 's2', userId: 'u-adm' }),
            ],
          }),
        ],
      });

      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      assigneeUpdateManyMock.mockResolvedValueOnce({ count: 0 });
      await expect(service.approve('ap-1', 'u-t1', 'late')).rejects.toThrow(
        new ConflictException('审批状态已变化，请刷新后重试'),
      );
      expect(actionLogCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();

      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      stepFindFirstMock.mockResolvedValueOnce({
        id: 's2',
        stepOrder: 2,
        assignees: [{ userId: 'u-adm' }],
      });
      stepUpdateManyMock.mockResolvedValueOnce({ count: 0 });
      await expect(service.approve('ap-1', 'u-t1', 'race')).rejects.toThrow(
        new ConflictException('审批节点状态已变化，请刷新后重试'),
      );
      expect(notifyMock).not.toHaveBeenCalled();

      const txWithoutLock = {
        approval: {
          findUnique: approvalFindUniqueMock,
          findUniqueOrThrow: approvalFindUniqueOrThrowMock,
          update: approvalUpdateMock,
          updateMany: approvalUpdateManyMock,
        },
        approvalStep: {
          findFirst: stepFindFirstMock,
          update: stepUpdateMock,
          updateMany: stepUpdateManyMock,
        },
        approvalAssignee: {
          update: assigneeUpdateMock,
          updateMany: assigneeUpdateManyMock,
          count: assigneeCountMock,
        },
        approvalActionLog: { create: actionLogCreateMock },
      };
      transactionMock.mockImplementationOnce(
        (cb: (tx: typeof txWithoutLock) => unknown) => cb(txWithoutLock),
      );
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      assigneeCountMock.mockResolvedValueOnce(1);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      auditWriteMock.mockResolvedValueOnce(undefined);
      const callsBefore = queryRawMock.mock.calls.length;
      await expect(
        service.approve('ap-1', 'u-t1', 'nolock'),
      ).resolves.toMatchObject({ status: 'pending' });
      expect(queryRawMock.mock.calls.length).toBe(callsBefore);
    });
  });

  describe('reject', () => {
    it('rejects blank comment before Prisma, enforces 404/400/403', async () => {
      await expect(service.reject('ap-1', 'u-t1', '   ')).rejects.toThrow(
        new BadRequestException('退回时请填写原因'),
      );
      expect(approvalFindUniqueMock).not.toHaveBeenCalled();

      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.reject('ap-x', 'u-t1', 'no')).rejects.toThrow(
        new NotFoundException('申请不存在'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(
        makeApprovalRow({ status: 'approved' }),
      );
      await expect(service.reject('ap-1', 'u-t1', 'no')).rejects.toThrow(
        new BadRequestException('这张申请已经结束'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(service.reject('ap-1', 'u-other', 'no')).rejects.toThrow(
        new ForbiddenException('只有当前节点的待审批人可以处理'),
      );
    });

    it('rejects immediately on countersign/single, skipping siblings and cancelling waiting steps', async () => {
      const pending = makeApprovalRow({
        type: 'seal',
        title: '合同用印',
        steps: [
          makeStep({
            id: 's1',
            mode: 'countersign',
            status: 'pending',
            assignees: [
              makeAssignee({ id: 'a1', stepId: 's1', userId: 'u-t1' }),
              makeAssignee({ id: 'a2', stepId: 's1', userId: 'u-t2' }),
            ],
          }),
          makeStep({
            id: 's2',
            stepOrder: 2,
            mode: 'single',
            status: 'waiting',
            assignees: [
              makeAssignee({ id: 'a3', stepId: 's2', userId: 'u-adm' }),
            ],
          }),
        ],
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(
        makeApprovalRow({
          type: 'seal',
          title: '合同用印',
          status: 'rejected',
          comment: '缺少附件',
          decidedAt: new Date(),
        }),
      );
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.reject('ap-1', 'u-t1', '  缺少附件  ');

      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'a1', status: 'pending' },
        data: {
          status: 'rejected',
          comment: '缺少附件',
          decidedAt: expect.any(Date) as unknown,
        },
      });
      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { stepId: 's1', id: { not: 'a1' }, status: 'pending' },
        data: { status: 'skipped', decidedAt: expect.any(Date) as unknown },
      });
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { status: 'rejected' },
      });
      expect(stepUpdateManyMock).toHaveBeenCalledWith({
        where: { approvalId: 'ap-1', status: 'waiting' },
        data: { status: 'cancelled' },
      });
      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { stepId: { in: ['s2'] }, status: 'pending' },
        data: { status: 'skipped', decidedAt: expect.any(Date) as unknown },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-applicant',
          type: 'approval.rejected',
          title: '已退回：用印「合同用印」',
          link: '/approvals?id=ap-1',
          targetKey: 'ap-1',
        },
      ]);
      expect(res.status).toBe('rejected');
    });

    it('keeps or_sign pending on first reject when another pending assignee remains, and rejects when none remain', async () => {
      const pending = makeApprovalRow({
        steps: [
          makeStep({
            id: 's1',
            mode: 'or_sign',
            status: 'pending',
            assignees: [
              makeAssignee({ id: 'a1', stepId: 's1', userId: 'u-t1' }),
              makeAssignee({ id: 'a2', stepId: 's1', userId: 'u-t2' }),
            ],
          }),
        ],
      });

      // 1st reject -> remainingPending = 1 -> stays pending
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      assigneeCountMock.mockResolvedValueOnce(1);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const mid = await service.reject('ap-1', 'u-t1', '不同意1');
      expect(mid.status).toBe('pending');
      expect(stepUpdateMock).not.toHaveBeenCalled();
      expect(approvalUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();

      // 2nd reject -> remainingPending = 0 -> rejected
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      assigneeCountMock.mockResolvedValueOnce(0);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(
        makeApprovalRow({ status: 'rejected', decidedAt: new Date() }),
      );
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const final = await service.reject('ap-1', 'u-t2', '不同意2');
      expect(final.status).toBe('rejected');
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { status: 'rejected' },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        expect.objectContaining({
          userId: 'u-applicant',
          type: 'approval.rejected',
        }),
      ]);
    });

    it('supports legacy step-less approval reject fallback', async () => {
      const legacy = makeApprovalRow({ steps: [] });
      approvalFindUniqueMock.mockResolvedValueOnce(legacy);
      await expect(service.reject('ap-1', 'u-other', 'no')).rejects.toThrow(
        new ForbiddenException('只有指定的审批人可以处理'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(legacy);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce({
        ...legacy,
        status: 'rejected',
        comment: 'no',
      });
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.reject('ap-1', 'u-approver', 'no');
      expect(res.status).toBe('rejected');
      expect(approvalUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'ap-1', status: 'pending' },
        data: {
          status: 'rejected',
          comment: 'no',
          decidedAt: expect.any(Date) as unknown,
        },
      });
    });
  });

  describe('addSign', () => {
    it('enforces 404/400-terminal/403-non-active and validates approverIds (empty, applicant, non-reviewer, parallel duplicate)', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.addSign('ap-x', 'u-t1', {
          position: 'before',
          approverIds: ['u-t2'],
        }),
      ).rejects.toThrow(new NotFoundException('申请不存在'));

      approvalFindUniqueMock.mockResolvedValueOnce(
        makeApprovalRow({ status: 'approved' }),
      );
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'after',
          approverIds: ['u-t2'],
        }),
      ).rejects.toThrow(new BadRequestException('这张申请已经结束'));

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(
        service.addSign('ap-1', 'u-other', {
          position: 'parallel',
          approverIds: ['u-t2'],
        }),
      ).rejects.toThrow(
        new ForbiddenException('只有当前节点的待审批人可以处理'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'after',
          approverIds: [],
        }),
      ).rejects.toThrow(new BadRequestException('请至少选择一名加签审批人'));

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'parallel',
          approverIds: ['u-applicant'],
        }),
      ).rejects.toThrow(new BadRequestException('不能将申请人设为审批人'));

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      userFindManyMock.mockResolvedValueOnce([]);
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'parallel',
          approverIds: ['u-member'],
        }),
      ).rejects.toThrow(
        new BadRequestException('请选择在职的教师或实验室管理员'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-approver', username: 'prof_wang' },
      ]);
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'parallel',
          approverIds: ['u-approver'],
        }),
      ).rejects.toThrow(
        new BadRequestException('所选审批人已在当前节点待审批列表中'),
      );
    });

    it('handles before add-sign: shifts stepOrders, demotes active step to waiting, inserts pending step, notifies & audits', async () => {
      const pending = makeApprovalRow();
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-rev3', username: 'rev3' },
      ]);
      stepCreateMock.mockResolvedValueOnce({ id: 'step-before' });
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.addSign('ap-1', 'u-approver', {
        position: 'before',
        approverIds: ['u-rev3'],
        comment: '请先预审',
      });

      expect(stepUpdateManyMock).toHaveBeenCalledWith({
        where: { approvalId: 'ap-1', stepOrder: { gte: 1 } },
        data: { stepOrder: { increment: 1 } },
      });
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 'step-1' },
        data: { status: 'waiting' },
      });
      expect(stepCreateMock).toHaveBeenCalledWith({
        data: {
          approvalId: 'ap-1',
          stepOrder: 1,
          name: '前加签',
          mode: 'single',
          status: 'pending',
          assignees: { create: [{ userId: 'u-rev3', status: 'pending' }] },
        },
      });
      expect(approvalUpdateMock).toHaveBeenCalledWith({
        where: { id: 'ap-1' },
        data: { currentStepOrder: 1, approverId: 'u-rev3' },
      });
      expect(actionLogCreateMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'add_sign',
          stepId: 'step-before',
          comment: '请先预审',
        }) as unknown,
      });
      expect(notifyMock).toHaveBeenCalledWith([
        expect.objectContaining({
          userId: 'u-rev3',
          type: 'approval.pending',
        }),
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-approver',
        'approval.add_sign',
        'approval',
        'ap-1',
        expect.stringContaining('before'),
      );
    });

    it('handles after add-sign: shifts later steps, inserts waiting step, does NOT notify immediately', async () => {
      const pending = makeApprovalRow();
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-adm', username: 'lab_admin' },
      ]);
      stepCreateMock.mockResolvedValueOnce({ id: 'step-after' });
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.addSign('ap-1', 'u-approver', {
        position: 'after',
        approverIds: ['u-adm'],
        mode: 'or_sign',
        name: '复核',
      });

      expect(stepUpdateManyMock).toHaveBeenCalledWith({
        where: { approvalId: 'ap-1', stepOrder: { gt: 1 } },
        data: { stepOrder: { increment: 1 } },
      });
      expect(stepCreateMock).toHaveBeenCalledWith({
        data: {
          approvalId: 'ap-1',
          stepOrder: 2,
          name: '复核',
          mode: 'or_sign',
          status: 'waiting',
          assignees: { create: [{ userId: 'u-adm', status: 'pending' }] },
        },
      });
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-approver',
        'approval.add_sign',
        'approval',
        'ap-1',
        expect.stringContaining('after'),
      );
    });

    it('handles parallel add-sign: appends new pending assignees, defaults mode to countersign, notifies new assignees', async () => {
      const pending = makeApprovalRow();
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-approver', username: 'prof_wang' },
        { id: 'u-rev3', username: 'rev3' },
      ]);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.addSign('ap-1', 'u-approver', {
        position: 'parallel',
        approverIds: ['u-approver', 'u-rev3'],
        comment: '并行会签',
      });

      expect(assigneeCreateManyMock).toHaveBeenCalledWith({
        data: [{ stepId: 'step-1', userId: 'u-rev3', status: 'pending' }],
      });
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 'step-1' },
        data: { mode: 'countersign' },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        expect.objectContaining({
          userId: 'u-rev3',
          type: 'approval.pending',
        }),
      ]);
    });

    it('rejects downgrading a countersign step to or_sign or single, and still allows single to become or_sign', async () => {
      const countersign = makeApprovalRow({
        steps: [
          makeStep({
            id: 'step-1',
            mode: 'countersign',
            assignees: [
              makeAssignee({
                id: 'a1',
                userId: 'u-approver',
                status: 'pending',
              }),
            ],
          }),
        ],
      });
      approvalFindUniqueMock.mockResolvedValueOnce(countersign);
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'parallel',
          approverIds: ['u-rev3'],
          mode: 'or_sign',
        }),
      ).rejects.toThrow(new BadRequestException('会签节点不能降级审批模式'));

      approvalFindUniqueMock.mockResolvedValueOnce(countersign);
      await expect(
        service.addSign('ap-1', 'u-approver', {
          position: 'parallel',
          approverIds: ['u-rev3'],
          mode: 'single',
        }),
      ).rejects.toThrow(new BadRequestException('会签节点不能降级审批模式'));
      expect(assigneeCreateManyMock).not.toHaveBeenCalled();
      expect(stepUpdateMock).not.toHaveBeenCalled();

      const single = makeApprovalRow();
      approvalFindUniqueMock.mockResolvedValueOnce(single);
      userFindManyMock.mockResolvedValueOnce([
        { id: 'u-rev3', username: 'rev3' },
      ]);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(single);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);
      await service.addSign('ap-1', 'u-approver', {
        position: 'parallel',
        approverIds: ['u-rev3'],
        mode: 'or_sign',
      });
      expect(stepUpdateMock).toHaveBeenCalledWith({
        where: { id: 'step-1' },
        data: { mode: 'or_sign' },
      });
    });
  });

  describe('delegate', () => {
    it('enforces 404 -> 400 terminal -> 403 non-active BEFORE 400 self/applicant/non-reviewer checks', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.delegate('ap-x', 'u-t1', { targetUserId: 'u-t2' }),
      ).rejects.toThrow(new NotFoundException('申请不存在'));

      approvalFindUniqueMock.mockResolvedValueOnce(
        makeApprovalRow({ status: 'approved' }),
      );
      await expect(
        service.delegate('ap-1', 'u-approver', { targetUserId: 'u-t2' }),
      ).rejects.toThrow(new BadRequestException('这张申请已经结束'));

      // Unrelated user attempting self-delegation MUST get 403 (not 400)!
      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(
        service.delegate('ap-1', 'u-outsider', { targetUserId: 'u-outsider' }),
      ).rejects.toThrow(
        new ForbiddenException('只有当前节点的待审批人可以处理'),
      );

      // Active assignee attempting self-delegation gets 400
      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(
        service.delegate('ap-1', 'u-approver', { targetUserId: 'u-approver' }),
      ).rejects.toThrow(new BadRequestException('不能代批给自己'));

      // Active assignee delegating to applicant gets 400
      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(
        service.delegate('ap-1', 'u-approver', { targetUserId: 'u-applicant' }),
      ).rejects.toThrow(new BadRequestException('不能将审批代批给申请人'));

      // Non-reviewer / inactive target gets 400
      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      userFindFirstMock.mockResolvedValueOnce(null);
      await expect(
        service.delegate('ap-1', 'u-approver', { targetUserId: 'u-member' }),
      ).rejects.toThrow(
        new BadRequestException('请选择在职的教师或实验室管理员'),
      );
    });

    it('marks caller delegated, creates target pending assignee with delegatedFromId, logs, notifies, and audits', async () => {
      const pending = makeApprovalRow();
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      userFindFirstMock.mockResolvedValueOnce({
        id: 'u-rev3',
        username: 'rev3',
      });
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(pending);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.delegate('ap-1', 'u-approver', {
        targetUserId: 'u-rev3',
        comment: '  出差代批  ',
      });

      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'asg-u-approver', status: 'pending' },
        data: {
          status: 'delegated',
          comment: '出差代批',
          decidedAt: expect.any(Date) as unknown,
        },
      });
      expect(assigneeCreateMock).toHaveBeenCalledWith({
        data: {
          stepId: 'step-1',
          userId: 'u-rev3',
          delegatedFromId: 'u-approver',
          status: 'pending',
        },
      });
      expect(approvalUpdateMock).toHaveBeenCalledWith({
        where: { id: 'ap-1' },
        data: { approverId: 'u-rev3' },
      });
      expect(actionLogCreateMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'delegate',
          comment: '出差代批',
        }) as unknown,
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-rev3',
          type: 'approval.pending',
          title: '待审批（代批）：请假「请假申请」',
          link: '/approvals?id=ap-1',
          targetKey: 'ap-1:delegate:step-1:u-rev3',
        },
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-approver',
        'approval.delegate',
        'approval',
        'ap-1',
        '将审批「请假申请」代批转交给 rev3',
      );
    });

    it('rejects delegate when the target already has a pending row and does not drop the caller vote', async () => {
      const pending = makeApprovalRow({
        steps: [
          makeStep({
            id: 'step-1',
            mode: 'countersign',
            assignees: [
              makeAssignee({
                id: 'a1',
                userId: 'u-approver',
                status: 'pending',
              }),
              makeAssignee({ id: 'a2', userId: 'u-t2', status: 'pending' }),
            ],
          }),
        ],
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      userFindFirstMock.mockResolvedValueOnce({ id: 'u-t2', username: 't2' });

      await expect(
        service.delegate('ap-1', 'u-approver', { targetUserId: 'u-t2' }),
      ).rejects.toThrow(new BadRequestException('对方已在当前节点审批列表中'));

      expect(assigneeUpdateManyMock).not.toHaveBeenCalled();
      expect(assigneeCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('rejects missing, non-applicant (403), and terminal approvals (400) without mutating', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.cancel('ap-missing', 'u-applicant')).rejects.toThrow(
        new NotFoundException('申请不存在'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(service.cancel('ap-1', 'u-approver')).rejects.toThrow(
        new ForbiddenException('只有申请人可以撤回'),
      );

      for (const status of ['approved', 'rejected', 'cancelled'] as const) {
        approvalFindUniqueMock.mockResolvedValueOnce(
          makeApprovalRow({ status }),
        );
        await expect(service.cancel('ap-1', 'u-applicant')).rejects.toThrow(
          new BadRequestException('这张申请已经结束'),
        );
      }

      expect(approvalUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('cancels pending approval & remaining steps, skips pending assignees, logs cancel, audits, and does NOT notify', async () => {
      const pending = makeApprovalRow({
        title: '报销差旅',
        steps: [
          makeStep({ id: 's1', stepOrder: 1, status: 'approved' }),
          makeStep({ id: 's2', stepOrder: 2, status: 'pending' }),
          makeStep({ id: 's3', stepOrder: 3, status: 'waiting' }),
        ],
      });
      const cancelled = makeApprovalRow({
        title: '报销差旅',
        status: 'cancelled',
        decidedAt: new Date('2026-06-15T12:00:00.000Z'),
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      approvalFindUniqueOrThrowMock.mockResolvedValueOnce(cancelled);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.cancel('ap-1', 'u-applicant');

      expect(stepUpdateManyMock).toHaveBeenCalledWith({
        where: { approvalId: 'ap-1', status: { in: ['pending', 'waiting'] } },
        data: { status: 'cancelled' },
      });
      expect(assigneeUpdateManyMock).toHaveBeenCalledWith({
        where: { stepId: { in: ['s2', 's3'] }, status: 'pending' },
        data: { status: 'skipped', decidedAt: expect.any(Date) as unknown },
      });
      expect(approvalUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'ap-1', status: 'pending' },
        data: { status: 'cancelled', decidedAt: expect.any(Date) as unknown },
      });
      expect(actionLogCreateMock).toHaveBeenCalledWith({
        data: {
          approvalId: 'ap-1',
          actorId: 'u-applicant',
          action: 'cancel',
          comment: '',
        },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-applicant',
        'approval.cancel',
        'approval',
        'ap-1',
        '撤回了审批「报销差旅」',
      );
      expect(notifyMock).not.toHaveBeenCalled();
      expect(res.status).toBe('cancelled');
      expect(res).not.toHaveProperty('applicantId');
      expect(res).not.toHaveProperty('approverId');
    });
  });
});
