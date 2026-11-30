import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApprovalStatus, ApprovalType } from '@prisma/client';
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
    approverId: string;
    comment: string;
    decidedAt: Date | null;
    createdAt: Date;
  }> = {},
) {
  const applicantId = overrides.applicantId ?? 'u-applicant';
  const approverId = overrides.approverId ?? 'u-approver';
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
    comment: overrides.comment ?? '',
    decidedAt: overrides.decidedAt ?? null,
    createdAt: overrides.createdAt ?? new Date('2026-06-14T10:00:00.000Z'),
    applicant: { id: applicantId, username: 'alice' },
    approver: { id: approverId, username: 'prof_wang' },
  };
}

describe('ApprovalsService', () => {
  let service: ApprovalsService;
  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let approvalFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notifyMock: jest.Mock<Promise<void>, [NotifyInput[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    userFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    userFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    approvalFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    notifyMock = jest.fn<Promise<void>, [NotifyInput[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ApprovalsService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findMany: userFindManyMock,
              findFirst: userFindFirstMock,
            },
            approval: {
              findMany: approvalFindManyMock,
              findUnique: approvalFindUniqueMock,
              create: approvalCreateMock,
              update: approvalUpdateMock,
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
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('throws BadRequestException for invalid scope without querying Prisma', async () => {
      await expect(service.list('u-1', 'all')).rejects.toThrow(
        new BadRequestException('scope 只能是 mine 或 inbox'),
      );
      await expect(service.list('u-1', '')).rejects.toThrow(
        new BadRequestException('scope 只能是 mine 或 inbox'),
      );
      expect(approvalFindManyMock).not.toHaveBeenCalled();
    });

    it('lists applicant approvals for mine and approver approvals for inbox while stripping raw FK IDs', async () => {
      const row = makeApprovalRow();
      approvalFindManyMock.mockResolvedValue([row]);

      const mineRes = await service.list('u-applicant', 'mine');
      expect(approvalFindManyMock).toHaveBeenLastCalledWith({
        where: { applicantId: 'u-applicant' },
        include: approvalInclude,
        orderBy: { createdAt: 'desc' },
      });
      expect(mineRes).toEqual([
        {
          id: row.id,
          type: row.type,
          title: row.title,
          content: row.content,
          startDate: row.startDate,
          endDate: row.endDate,
          status: row.status,
          comment: row.comment,
          decidedAt: row.decidedAt,
          createdAt: row.createdAt,
          applicant: row.applicant,
          approver: row.approver,
        },
      ]);
      expect(mineRes[0]).not.toHaveProperty('applicantId');
      expect(mineRes[0]).not.toHaveProperty('approverId');

      await service.list('u-approver', 'inbox');
      expect(approvalFindManyMock).toHaveBeenLastCalledWith({
        where: { approverId: 'u-approver' },
        include: approvalInclude,
        orderBy: { createdAt: 'desc' },
      });
    });
  });

  describe('get', () => {
    it('throws NotFoundException when missing and ForbiddenException for unrelated user', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.get('ap-missing', 'u-1')).rejects.toThrow(
        new NotFoundException('申请不存在'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(service.get('ap-1', 'u-outsider')).rejects.toThrow(
        new ForbiddenException('无权查看这张申请'),
      );
    });

    it('returns view model for both applicant and designated approver', async () => {
      const row = makeApprovalRow({ status: 'approved' });
      approvalFindUniqueMock.mockResolvedValue(row);

      const asApplicant = await service.get('ap-1', 'u-applicant');
      const asApprover = await service.get('ap-1', 'u-approver');

      expect(approvalFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'ap-1' },
        include: approvalInclude,
      });
      expect(asApplicant).not.toHaveProperty('applicantId');
      expect(asApplicant).not.toHaveProperty('approverId');
      expect(asApprover).toEqual(asApplicant);
    });
  });

  describe('create', () => {
    it('rejects empty/whitespace title, self-approver, and endDate < startDate before querying Prisma', async () => {
      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '   ',
          approverId: 'u-2',
        }),
      ).rejects.toThrow(new BadRequestException('请填写标题'));

      await expect(
        service.create('u-1', {
          type: 'leave',
          title: '请假',
          approverId: 'u-1',
        }),
      ).rejects.toThrow(new BadRequestException('不能把申请交给自己'));

      await expect(
        service.create('u-1', {
          type: 'trip',
          title: '出差',
          startDate: new Date('2026-06-15T00:00:00.000Z'),
          endDate: new Date('2026-06-14T23:59:59.000Z'),
          approverId: 'u-2',
        }),
      ).rejects.toThrow(new BadRequestException('结束日期不能早于开始日期'));

      expect(userFindFirstMock).not.toHaveBeenCalled();
      expect(approvalCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('rejects missing, disabled, or non-reviewer approver without creating approval', async () => {
      userFindFirstMock.mockResolvedValue(null);

      await expect(
        service.create('u-1', {
          type: 'expense',
          title: '报销',
          approverId: 'u-invalid',
        }),
      ).rejects.toThrow(
        new BadRequestException('请选择在职的教师或实验室管理员'),
      );

      expect(userFindFirstMock).toHaveBeenCalledWith({
        where: { ...reviewerWhere, id: 'u-invalid' },
        select: { id: true, username: true },
      });
      expect(approvalCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('creates approval with trimmed fields, defaults omitted content, allows same-day/partial dates, notifies & audits', async () => {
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
      userFindFirstMock.mockResolvedValue({
        id: 'u-prof',
        username: 'prof_wang',
      });
      approvalCreateMock.mockResolvedValue(created);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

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
      expect(res).not.toHaveProperty('applicantId');
      expect(res).not.toHaveProperty('approverId');
    });

    it('trims explicit content, supports single-sided dates, and uses exact APPROVAL_TYPE_LABEL for every type', async () => {
      expect(APPROVAL_TYPE_LABEL).toEqual({
        leave: '请假',
        trip: '出差',
        expense: '报销',
        purchase: '采购',
        seal: '用印',
        borrow: '设备借用',
      });

      for (const [type, label] of Object.entries(APPROVAL_TYPE_LABEL) as Array<
        [ApprovalType, string]
      >) {
        const startOnly = new Date('2026-06-20T00:00:00.000Z');
        const created = makeApprovalRow({
          id: `ap-${type}`,
          type,
          title: '测试申请',
          content: '详情',
          startDate: startOnly,
          endDate: null,
          applicantId: 'u-1',
          approverId: 'u-prof',
        });
        userFindFirstMock.mockResolvedValueOnce({
          id: 'u-prof',
          username: 'prof_wang',
        });
        approvalCreateMock.mockResolvedValueOnce(created);
        notifyMock.mockResolvedValueOnce(undefined);
        auditWriteMock.mockResolvedValueOnce(undefined);

        await service.create('u-1', {
          type,
          title: '测试申请',
          content: '  详情  ',
          startDate: startOnly,
          approverId: 'u-prof',
        });

        expect(approvalCreateMock).toHaveBeenLastCalledWith({
          data: {
            type,
            title: '测试申请',
            content: '详情',
            startDate: startOnly,
            endDate: undefined,
            applicantId: 'u-1',
            approverId: 'u-prof',
          },
          include: approvalInclude,
        });
        expect(notifyMock).toHaveBeenLastCalledWith([
          expect.objectContaining({
            title: `待审批：${label}「测试申请」`,
          }),
        ]);
      }
    });
  });

  describe('approve', () => {
    it('rejects missing, non-approver, and already-decided approvals without mutating', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.approve('ap-missing', 'u-approver')).rejects.toThrow(
        new NotFoundException('申请不存在'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(service.approve('ap-1', 'u-other')).rejects.toThrow(
        new ForbiddenException('只有指定的审批人可以处理'),
      );

      for (const status of ['approved', 'rejected', 'cancelled'] as const) {
        approvalFindUniqueMock.mockResolvedValueOnce(
          makeApprovalRow({ status }),
        );
        await expect(service.approve('ap-1', 'u-approver')).rejects.toThrow(
          new BadRequestException('这张申请已经结束'),
        );
      }

      expect(approvalUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('approves pending request, trims comment (defaulting undefined to empty string), notifies applicant, and writes audit log', async () => {
      const pending = makeApprovalRow({ type: 'purchase', title: '买显卡' });
      const approved = makeApprovalRow({
        type: 'purchase',
        title: '买显卡',
        status: 'approved',
        comment: '同意采购',
        decidedAt: new Date('2026-06-15T12:00:00.000Z'),
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      approvalUpdateMock.mockResolvedValueOnce(approved);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.approve('ap-1', 'u-approver', '  同意采购  ');
      expect(approvalUpdateMock).toHaveBeenLastCalledWith({
        where: { id: 'ap-1' },
        data: {
          status: 'approved',
          comment: '同意采购',
          decidedAt: expect.any(Date) as unknown,
        },
        include: approvalInclude,
      });
      expect(notifyMock).toHaveBeenLastCalledWith([
        {
          userId: 'u-applicant',
          type: 'approval.approved',
          title: '已通过：采购「买显卡」',
          link: '/approvals?id=ap-1',
          targetKey: 'ap-1',
        },
      ]);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-approver',
        'approval.approve',
        'approval',
        'ap-1',
        '通过了审批「买显卡」',
      );
      expect(res).not.toHaveProperty('applicantId');

      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      approvalUpdateMock.mockResolvedValueOnce({ ...approved, comment: '' });
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.approve('ap-1', 'u-approver');
      expect(approvalUpdateMock).toHaveBeenLastCalledWith({
        where: { id: 'ap-1' },
        data: {
          status: 'approved',
          comment: '',
          decidedAt: expect.any(Date) as unknown,
        },
        include: approvalInclude,
      });
    });

    it('skips notifications.notify when updated row has applicantId === approverId while still auditing', async () => {
      const selfRow = makeApprovalRow({
        applicantId: 'u-same',
        approverId: 'u-same',
      });
      approvalFindUniqueMock.mockResolvedValueOnce(selfRow);
      approvalUpdateMock.mockResolvedValueOnce({
        ...selfRow,
        status: 'approved',
        decidedAt: new Date('2026-06-15T12:00:00.000Z'),
      });
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.approve('ap-1', 'u-same', 'ok');

      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-same',
        'approval.approve',
        'approval',
        'ap-1',
        '通过了审批「请假申请」',
      );
    });
  });

  describe('reject', () => {
    it('throws BadRequestException for blank comment BEFORE querying Prisma', async () => {
      await expect(service.reject('ap-1', 'u-approver', '   ')).rejects.toThrow(
        new BadRequestException('退回时请填写原因'),
      );
      await expect(service.reject('ap-1', 'u-approver', '')).rejects.toThrow(
        new BadRequestException('退回时请填写原因'),
      );

      expect(approvalFindUniqueMock).not.toHaveBeenCalled();
      expect(approvalUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('propagates 404/403/400 from ensurePendingForApprover without mutating', async () => {
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.reject('ap-missing', 'u-approver', '原因'),
      ).rejects.toThrow(new NotFoundException('申请不存在'));

      approvalFindUniqueMock.mockResolvedValueOnce(makeApprovalRow());
      await expect(service.reject('ap-1', 'u-other', '原因')).rejects.toThrow(
        new ForbiddenException('只有指定的审批人可以处理'),
      );

      approvalFindUniqueMock.mockResolvedValueOnce(
        makeApprovalRow({ status: 'approved' }),
      );
      await expect(
        service.reject('ap-1', 'u-approver', '原因'),
      ).rejects.toThrow(new BadRequestException('这张申请已经结束'));

      expect(approvalUpdateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('rejects pending approval, trims reason, notifies applicant, and writes audit log', async () => {
      const pending = makeApprovalRow({ type: 'seal', title: '合同用印' });
      const rejected = makeApprovalRow({
        type: 'seal',
        title: '合同用印',
        status: 'rejected',
        comment: '缺少附件',
        decidedAt: new Date('2026-06-15T12:00:00.000Z'),
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      approvalUpdateMock.mockResolvedValueOnce(rejected);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.reject('ap-1', 'u-approver', '  缺少附件  ');

      expect(approvalUpdateMock).toHaveBeenCalledWith({
        where: { id: 'ap-1' },
        data: {
          status: 'rejected',
          comment: '缺少附件',
          decidedAt: expect.any(Date) as unknown,
        },
        include: approvalInclude,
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
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-approver',
        'approval.reject',
        'approval',
        'ap-1',
        '退回了审批「合同用印」',
      );
      expect(res).not.toHaveProperty('approverId');
    });

    it('skips notifications.notify on reject when applicantId === approverId', async () => {
      const selfRow = makeApprovalRow({
        applicantId: 'u-same',
        approverId: 'u-same',
      });
      approvalFindUniqueMock.mockResolvedValueOnce(selfRow);
      approvalUpdateMock.mockResolvedValueOnce({
        ...selfRow,
        status: 'rejected',
        comment: '退回',
      });
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.reject('ap-1', 'u-same', '退回');
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('cancel', () => {
    it('rejects missing, non-applicant, and non-pending approvals without mutating', async () => {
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

    it('cancels pending approval, writes audit log, and does NOT call notifications.notify', async () => {
      const pending = makeApprovalRow({ title: '报销差旅' });
      const cancelled = makeApprovalRow({
        title: '报销差旅',
        status: 'cancelled',
        decidedAt: new Date('2026-06-15T12:00:00.000Z'),
      });
      approvalFindUniqueMock.mockResolvedValueOnce(pending);
      approvalUpdateMock.mockResolvedValueOnce(cancelled);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.cancel('ap-1', 'u-applicant');

      expect(approvalUpdateMock).toHaveBeenCalledWith({
        where: { id: 'ap-1' },
        data: {
          status: 'cancelled',
          decidedAt: expect.any(Date) as unknown,
        },
        include: approvalInclude,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-applicant',
        'approval.cancel',
        'approval',
        'ap-1',
        '撤回了审批「报销差旅」',
      );
      expect(notifyMock).not.toHaveBeenCalled();
      expect(res).toEqual({
        id: cancelled.id,
        type: cancelled.type,
        title: cancelled.title,
        content: cancelled.content,
        startDate: cancelled.startDate,
        endDate: cancelled.endDate,
        status: 'cancelled',
        comment: cancelled.comment,
        decidedAt: cancelled.decidedAt,
        createdAt: cancelled.createdAt,
        applicant: cancelled.applicant,
        approver: cancelled.approver,
      });
      expect(res).not.toHaveProperty('applicantId');
      expect(res).not.toHaveProperty('approverId');
    });
  });
});
