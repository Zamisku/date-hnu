import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApprovalStepMode, ApprovalType, Prisma } from '@prisma/client';
import { calendarDate } from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AddSignPosition } from './dto';

export const APPROVAL_TYPE_LABEL: Record<ApprovalType, string> = {
  leave: '请假',
  trip: '出差',
  expense: '报销',
  purchase: '采购',
  seal: '用印',
  borrow: '设备借用',
};

const approvalInclude = {
  applicant: { select: { id: true, username: true } },
  approver: { select: { id: true, username: true } },
  steps: {
    orderBy: { stepOrder: 'asc' as const },
    include: {
      assignees: {
        orderBy: { createdAt: 'asc' as const },
        include: {
          user: { select: { id: true, username: true } },
          delegatedFrom: { select: { id: true, username: true } },
        },
      },
    },
  },
  actionLogs: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      actor: { select: { id: true, username: true } },
    },
  },
} satisfies Prisma.ApprovalInclude;

type ApprovalRow = Prisma.ApprovalGetPayload<{
  include: typeof approvalInclude;
}>;

const reviewerWhere = {
  status: 'active' as const,
  roles: {
    some: {
      role: {
        permissions: { some: { permission: { code: 'approval.review' } } },
      },
    },
  },
};

interface NormalizedStep {
  name: string;
  mode: ApprovalStepMode;
  approverIds: string[];
}

export interface CreateApprovalInput {
  type: ApprovalType;
  title: string;
  content?: string;
  startDate?: Date;
  endDate?: Date;
  approverId?: string;
  steps?: Array<{
    name?: string;
    mode?: ApprovalStepMode;
    approverIds: string[];
  }>;
}

export interface AddSignInput {
  position: AddSignPosition;
  approverIds: string[];
  mode?: ApprovalStepMode;
  name?: string;
  comment?: string;
}

export interface DelegateInput {
  targetUserId: string;
  comment?: string;
}

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async approvers(userId: string) {
    return this.prisma.user.findMany({
      where: { ...reviewerWhere, id: { not: userId } },
      select: {
        id: true,
        username: true,
        department: { select: { name: true } },
      },
      orderBy: { username: 'asc' },
    });
  }

  async list(userId: string, scope: string) {
    if (scope !== 'mine' && scope !== 'inbox' && scope !== 'all') {
      throw new BadRequestException('scope 只能是 mine、inbox 或 all');
    }

    let where: Prisma.ApprovalWhereInput;
    if (scope === 'mine') {
      where = { applicantId: userId };
    } else if (scope === 'inbox') {
      where = {
        status: 'pending',
        OR: [
          {
            steps: {
              some: {
                status: 'pending',
                assignees: {
                  some: {
                    userId,
                    status: 'pending',
                  },
                },
              },
            },
          },
          {
            approverId: userId,
            steps: { none: {} },
          },
        ],
      };
    } else {
      const admin = await this.isAdmin(userId);
      where = admin
        ? {}
        : {
            OR: [
              { applicantId: userId },
              { approverId: userId },
              {
                steps: {
                  some: {
                    assignees: {
                      some: { userId },
                    },
                  },
                },
              },
            ],
          };
    }

    const rows = await this.prisma.approval.findMany({
      where,
      include: approvalInclude,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => this.toView(row));
  }

  async get(id: string, userId: string) {
    const row = await this.ensureVisible(id, userId);
    return this.toView(row);
  }

  async create(userId: string, input: CreateApprovalInput) {
    const title = input.title.trim();
    if (!title) throw new BadRequestException('请填写标题');
    if (
      input.startDate &&
      input.endDate &&
      calendarDate(input.endDate) < calendarDate(input.startDate)
    ) {
      throw new BadRequestException('结束日期不能早于开始日期');
    }

    const normalizedSteps = this.normalizeCreateSteps(input);
    const allApproverIds = Array.from(
      new Set(normalizedSteps.flatMap((s) => s.approverIds)),
    );
    if (allApproverIds.includes(userId)) {
      throw new BadRequestException('不能把申请交给自己');
    }

    const validReviewers = await this.prisma.user.findMany({
      where: { ...reviewerWhere, id: { in: allApproverIds } },
      select: { id: true, username: true },
    });
    if (validReviewers.length !== allApproverIds.length) {
      throw new BadRequestException('请选择在职的教师或实验室管理员');
    }
    const reviewerMap = new Map(validReviewers.map((u) => [u.id, u]));

    const firstStepApprovers = normalizedSteps[0].approverIds;
    const created = await this.prisma.approval.create({
      data: {
        type: input.type,
        title,
        content: input.content?.trim() ?? '',
        startDate: input.startDate,
        endDate: input.endDate,
        applicantId: userId,
        approverId: firstStepApprovers[0],
        currentStepOrder: 1,
        steps: {
          create: normalizedSteps.map((step, index) => ({
            stepOrder: index + 1,
            name: step.name,
            mode: step.mode,
            status: index === 0 ? 'pending' : 'waiting',
            assignees: {
              create: step.approverIds.map((uid) => ({
                userId: uid,
                status: 'pending',
              })),
            },
          })),
        },
        actionLogs: {
          create: {
            actorId: userId,
            action: 'submit',
            comment: '',
            meta: JSON.stringify({ stepCount: normalizedSteps.length }),
          },
        },
      },
      include: approvalInclude,
    });

    const label = APPROVAL_TYPE_LABEL[created.type];
    await this.notifications.notify(
      firstStepApprovers.map((uid) => ({
        userId: uid,
        type: 'approval.pending',
        title: `待审批：${label}「${created.title}」`,
        link: `/approvals?id=${created.id}`,
        targetKey: created.id,
      })),
    );

    const firstNames = firstStepApprovers
      .map((uid) => reviewerMap.get(uid)?.username ?? uid)
      .join('、');
    await this.audit.write(
      userId,
      'approval.create',
      'approval',
      created.id,
      normalizedSteps.length > 1
        ? `提交了${label}「${created.title}」（共 ${normalizedSteps.length} 级审批，首级审批人 ${firstNames}）`
        : `提交了${label}「${created.title}」，审批人 ${firstNames}`,
    );
    return this.toView(created);
  }

  async approve(id: string, userId: string, comment?: string) {
    const note = comment?.trim() ?? '';
    const now = new Date();
    let finalApproved = false;
    let nextStepId: string | null = null;
    let nextNotifyUserIds: string[] = [];
    let auditTitle = '';

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApprovalRow(tx, id);
      const row = await this.loadApprovalInTx(tx, id);
      auditTitle = row.title;
      if (row.status !== 'pending') {
        throw new BadRequestException('这张申请已经结束');
      }

      if (row.steps.length === 0) {
        if (row.approverId !== userId) {
          throw new ForbiddenException('只有指定的审批人可以处理');
        }
        await this.finalizePendingApproval(tx, id, {
          status: 'approved',
          comment: note,
          decidedAt: now,
        });
        await tx.approvalActionLog.create({
          data: {
            approvalId: id,
            actorId: userId,
            action: 'approve',
            comment: note,
          },
        });
        finalApproved = true;
        return tx.approval.findUniqueOrThrow({
          where: { id },
          include: approvalInclude,
        });
      }

      const { activeStep, myAssignee } = this.requireActivePendingAssignee(
        row,
        userId,
      );
      await this.claimPendingAssignee(tx, myAssignee.id, {
        status: 'approved',
        comment: note,
        decidedAt: now,
      });

      await tx.approvalActionLog.create({
        data: {
          approvalId: row.id,
          stepId: activeStep.id,
          actorId: userId,
          action: 'approve',
          comment: note,
          meta: JSON.stringify({
            stepOrder: activeStep.stepOrder,
            mode: activeStep.mode,
          }),
        },
      });

      let stepCompleted = false;
      if (activeStep.mode === 'single' || activeStep.mode === 'or_sign') {
        await tx.approvalAssignee.updateMany({
          where: {
            stepId: activeStep.id,
            id: { not: myAssignee.id },
            status: 'pending',
          },
          data: { status: 'skipped', decidedAt: now },
        });
        stepCompleted = true;
      } else {
        const remainingPending = await tx.approvalAssignee.count({
          where: {
            stepId: activeStep.id,
            status: 'pending',
          },
        });
        stepCompleted = remainingPending === 0;
      }

      if (stepCompleted) {
        await tx.approvalStep.update({
          where: { id: activeStep.id },
          data: { status: 'approved' },
        });

        const nextStep = await tx.approvalStep.findFirst({
          where: {
            approvalId: row.id,
            status: 'waiting',
          },
          orderBy: { stepOrder: 'asc' },
          include: {
            assignees: {
              where: { status: 'pending' },
              orderBy: { createdAt: 'asc' },
              select: { userId: true },
            },
          },
        });

        if (nextStep) {
          await this.advanceWaitingStep(tx, nextStep.id);
          await tx.approval.update({
            where: { id: row.id },
            data: {
              currentStepOrder: nextStep.stepOrder,
              approverId: nextStep.assignees[0]?.userId ?? row.approverId,
              ...(note ? { comment: note } : {}),
            },
          });
          nextStepId = nextStep.id;
          nextNotifyUserIds = nextStep.assignees
            .map((a) => a.userId)
            .filter((uid) => uid !== userId);
        } else {
          await this.finalizePendingApproval(tx, row.id, {
            status: 'approved',
            comment: note,
            decidedAt: now,
          });
          finalApproved = true;
        }
      }

      return tx.approval.findUniqueOrThrow({
        where: { id: row.id },
        include: approvalInclude,
      });
    });

    if (finalApproved) {
      await this.notifyApplicant(
        updated,
        userId,
        'approval.approved',
        '已通过',
      );
    } else if (nextNotifyUserIds.length > 0 && nextStepId) {
      const label = APPROVAL_TYPE_LABEL[updated.type];
      await this.notifications.notify(
        nextNotifyUserIds.map((uid) => ({
          userId: uid,
          type: 'approval.pending',
          title: `待审批：${label}「${updated.title}」`,
          link: `/approvals?id=${updated.id}`,
          targetKey: `${updated.id}:step:${nextStepId}`,
        })),
      );
    }

    await this.audit.write(
      userId,
      'approval.approve',
      'approval',
      id,
      `通过了审批「${auditTitle}」`,
    );
    return this.toView(updated);
  }

  async reject(id: string, userId: string, comment: string) {
    const note = comment.trim();
    if (!note) throw new BadRequestException('退回时请填写原因');

    const now = new Date();
    let stepRejected = false;
    let auditTitle = '';

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApprovalRow(tx, id);
      const row = await this.loadApprovalInTx(tx, id);
      auditTitle = row.title;
      if (row.status !== 'pending') {
        throw new BadRequestException('这张申请已经结束');
      }

      if (row.steps.length === 0) {
        if (row.approverId !== userId) {
          throw new ForbiddenException('只有指定的审批人可以处理');
        }
        await this.finalizePendingApproval(tx, id, {
          status: 'rejected',
          comment: note,
          decidedAt: now,
        });
        await tx.approvalActionLog.create({
          data: {
            approvalId: id,
            actorId: userId,
            action: 'reject',
            comment: note,
          },
        });
        stepRejected = true;
        return tx.approval.findUniqueOrThrow({
          where: { id },
          include: approvalInclude,
        });
      }

      const { activeStep, myAssignee } = this.requireActivePendingAssignee(
        row,
        userId,
      );
      await this.claimPendingAssignee(tx, myAssignee.id, {
        status: 'rejected',
        comment: note,
        decidedAt: now,
      });

      await tx.approvalActionLog.create({
        data: {
          approvalId: row.id,
          stepId: activeStep.id,
          actorId: userId,
          action: 'reject',
          comment: note,
          meta: JSON.stringify({
            stepOrder: activeStep.stepOrder,
            mode: activeStep.mode,
          }),
        },
      });

      if (activeStep.mode === 'single' || activeStep.mode === 'countersign') {
        await tx.approvalAssignee.updateMany({
          where: {
            stepId: activeStep.id,
            id: { not: myAssignee.id },
            status: 'pending',
          },
          data: { status: 'skipped', decidedAt: now },
        });
        stepRejected = true;
      } else {
        const remainingPending = await tx.approvalAssignee.count({
          where: {
            stepId: activeStep.id,
            status: 'pending',
          },
        });
        stepRejected = remainingPending === 0;
      }

      if (stepRejected) {
        await tx.approvalStep.update({
          where: { id: activeStep.id },
          data: { status: 'rejected' },
        });

        await tx.approvalStep.updateMany({
          where: {
            approvalId: row.id,
            status: 'waiting',
          },
          data: { status: 'cancelled' },
        });

        const waitingStepIds = row.steps
          .filter((s) => s.status === 'waiting')
          .map((s) => s.id);
        if (waitingStepIds.length > 0) {
          await tx.approvalAssignee.updateMany({
            where: {
              stepId: { in: waitingStepIds },
              status: 'pending',
            },
            data: { status: 'skipped', decidedAt: now },
          });
        }

        await this.finalizePendingApproval(tx, row.id, {
          status: 'rejected',
          comment: note,
          decidedAt: now,
        });
      }

      return tx.approval.findUniqueOrThrow({
        where: { id: row.id },
        include: approvalInclude,
      });
    });

    if (stepRejected) {
      await this.notifyApplicant(
        updated,
        userId,
        'approval.rejected',
        '已退回',
      );
    }

    await this.audit.write(
      userId,
      'approval.reject',
      'approval',
      id,
      `退回了审批「${auditTitle}」`,
    );
    return this.toView(updated);
  }

  async addSign(id: string, userId: string, input: AddSignInput) {
    const note = input.comment?.trim() ?? '';
    const customName = input.name?.trim() ?? '';
    let targetStepId = '';
    let notifyUserIds: string[] = [];
    let addedNames = '';
    let auditTitle = '';

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApprovalRow(tx, id);
      const row = await this.loadApprovalInTx(tx, id);
      auditTitle = row.title;
      if (row.status !== 'pending') {
        throw new BadRequestException('这张申请已经结束');
      }

      const { activeStep } = this.requireActivePendingAssignee(row, userId);

      const uniqueIds = Array.from(new Set(input.approverIds));
      if (uniqueIds.length === 0) {
        throw new BadRequestException('请至少选择一名加签审批人');
      }
      if (uniqueIds.includes(row.applicantId)) {
        throw new BadRequestException('不能将申请人设为审批人');
      }
      if (
        input.position === 'parallel' &&
        activeStep.mode === 'countersign' &&
        input.mode &&
        input.mode !== 'countersign'
      ) {
        throw new BadRequestException('会签节点不能降级审批模式');
      }

      const validReviewers = await this.prisma.user.findMany({
        where: { ...reviewerWhere, id: { in: uniqueIds } },
        select: { id: true, username: true },
      });
      if (validReviewers.length !== uniqueIds.length) {
        throw new BadRequestException('请选择在职的教师或实验室管理员');
      }

      let addedIds = uniqueIds;
      if (input.position === 'parallel') {
        const existingPendingIds = new Set(
          activeStep.assignees
            .filter((a) => a.status === 'pending')
            .map((a) => a.userId),
        );
        addedIds = uniqueIds.filter((uid) => !existingPendingIds.has(uid));
        if (addedIds.length === 0) {
          throw new BadRequestException('所选审批人已在当前节点待审批列表中');
        }
      }

      const reviewerMap = new Map(
        validReviewers.map((u) => [u.id, u.username]),
      );
      addedNames = addedIds
        .map((uid) => reviewerMap.get(uid) ?? uid)
        .join('、');
      targetStepId = activeStep.id;

      if (input.position === 'before') {
        const appliedMode: ApprovalStepMode = input.mode ?? 'single';
        await tx.approvalStep.updateMany({
          where: {
            approvalId: row.id,
            stepOrder: { gte: activeStep.stepOrder },
          },
          data: { stepOrder: { increment: 1 } },
        });
        await tx.approvalStep.update({
          where: { id: activeStep.id },
          data: { status: 'waiting' },
        });
        const newStep = await tx.approvalStep.create({
          data: {
            approvalId: row.id,
            stepOrder: activeStep.stepOrder,
            name: customName || '前加签',
            mode: appliedMode,
            status: 'pending',
            assignees: {
              create: addedIds.map((uid) => ({
                userId: uid,
                status: 'pending',
              })),
            },
          },
        });
        await tx.approval.update({
          where: { id: row.id },
          data: {
            currentStepOrder: activeStep.stepOrder,
            approverId: addedIds[0],
          },
        });
        targetStepId = newStep.id;
        notifyUserIds = addedIds;

        await tx.approvalActionLog.create({
          data: {
            approvalId: row.id,
            stepId: newStep.id,
            actorId: userId,
            action: 'add_sign',
            comment: note,
            meta: JSON.stringify({
              position: 'before',
              mode: appliedMode,
              approverIds: addedIds,
            }),
          },
        });
      } else if (input.position === 'after') {
        const appliedMode: ApprovalStepMode = input.mode ?? 'single';
        await tx.approvalStep.updateMany({
          where: {
            approvalId: row.id,
            stepOrder: { gt: activeStep.stepOrder },
          },
          data: { stepOrder: { increment: 1 } },
        });
        const newStep = await tx.approvalStep.create({
          data: {
            approvalId: row.id,
            stepOrder: activeStep.stepOrder + 1,
            name: customName || '后加签',
            mode: appliedMode,
            status: 'waiting',
            assignees: {
              create: addedIds.map((uid) => ({
                userId: uid,
                status: 'pending',
              })),
            },
          },
        });
        targetStepId = newStep.id;

        await tx.approvalActionLog.create({
          data: {
            approvalId: row.id,
            stepId: newStep.id,
            actorId: userId,
            action: 'add_sign',
            comment: note,
            meta: JSON.stringify({
              position: 'after',
              mode: appliedMode,
              approverIds: addedIds,
            }),
          },
        });
      } else {
        const appliedMode: ApprovalStepMode = input.mode ?? 'countersign';
        await tx.approvalAssignee.createMany({
          data: addedIds.map((uid) => ({
            stepId: activeStep.id,
            userId: uid,
            status: 'pending',
          })),
        });
        await tx.approvalStep.update({
          where: { id: activeStep.id },
          data: { mode: appliedMode },
        });
        targetStepId = activeStep.id;
        notifyUserIds = addedIds;

        await tx.approvalActionLog.create({
          data: {
            approvalId: row.id,
            stepId: activeStep.id,
            actorId: userId,
            action: 'add_sign',
            comment: note,
            meta: JSON.stringify({
              position: 'parallel',
              mode: appliedMode,
              approverIds: addedIds,
            }),
          },
        });
      }

      return tx.approval.findUniqueOrThrow({
        where: { id: row.id },
        include: approvalInclude,
      });
    });

    const label = APPROVAL_TYPE_LABEL[updated.type];
    if (notifyUserIds.length > 0) {
      await this.notifications.notify(
        notifyUserIds
          .filter((uid) => uid !== userId)
          .map((uid) => ({
            userId: uid,
            type: 'approval.pending',
            title: `待审批（加签）：${label}「${updated.title}」`,
            link: `/approvals?id=${updated.id}`,
            targetKey: `${updated.id}:add_sign:${targetStepId}`,
          })),
      );
    }

    await this.audit.write(
      userId,
      'approval.add_sign',
      'approval',
      id,
      `对审批「${auditTitle}」执行了加签（${input.position}），新增审批人 ${addedNames}`,
    );

    return this.toView(updated);
  }

  async delegate(id: string, userId: string, input: DelegateInput) {
    const note = input.comment?.trim() ?? '';
    const now = new Date();
    let auditTitle = '';
    let targetUserId = '';
    let targetUsername = '';
    let activeStepId = '';

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApprovalRow(tx, id);
      const row = await this.loadApprovalInTx(tx, id);
      auditTitle = row.title;
      if (row.status !== 'pending') {
        throw new BadRequestException('这张申请已经结束');
      }

      const { activeStep, myAssignee } = this.requireActivePendingAssignee(
        row,
        userId,
      );
      activeStepId = activeStep.id;

      if (input.targetUserId === userId) {
        throw new BadRequestException('不能代批给自己');
      }
      if (input.targetUserId === row.applicantId) {
        throw new BadRequestException('不能将审批代批给申请人');
      }

      const targetUser = await this.prisma.user.findFirst({
        where: { ...reviewerWhere, id: input.targetUserId },
        select: { id: true, username: true },
      });
      if (!targetUser) {
        throw new BadRequestException('请选择在职的教师或实验室管理员');
      }

      const alreadyPending = activeStep.assignees.some(
        (a) => a.userId === targetUser.id && a.status === 'pending',
      );
      if (alreadyPending) {
        throw new BadRequestException('对方已在当前节点审批列表中');
      }

      targetUserId = targetUser.id;
      targetUsername = targetUser.username;

      await this.claimPendingAssignee(tx, myAssignee.id, {
        status: 'delegated',
        comment: note,
        decidedAt: now,
      });
      await tx.approvalAssignee.create({
        data: {
          stepId: activeStep.id,
          userId: targetUser.id,
          delegatedFromId: userId,
          status: 'pending',
        },
      });

      if (row.approverId === userId) {
        await tx.approval.update({
          where: { id: row.id },
          data: { approverId: targetUser.id },
        });
      }

      await tx.approvalActionLog.create({
        data: {
          approvalId: row.id,
          stepId: activeStep.id,
          actorId: userId,
          action: 'delegate',
          comment: note,
          meta: JSON.stringify({
            targetUserId: targetUser.id,
            targetUsername: targetUser.username,
          }),
        },
      });

      return tx.approval.findUniqueOrThrow({
        where: { id: row.id },
        include: approvalInclude,
      });
    });

    const label = APPROVAL_TYPE_LABEL[updated.type];
    await this.notifications.notify([
      {
        userId: targetUserId,
        type: 'approval.pending',
        title: `待审批（代批）：${label}「${updated.title}」`,
        link: `/approvals?id=${updated.id}`,
        targetKey: `${updated.id}:delegate:${activeStepId}:${targetUserId}`,
      },
    ]);

    await this.audit.write(
      userId,
      'approval.delegate',
      'approval',
      id,
      `将审批「${auditTitle}」代批转交给 ${targetUsername}`,
    );

    return this.toView(updated);
  }

  async cancel(id: string, userId: string) {
    const now = new Date();
    let auditTitle = '';

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApprovalRow(tx, id);
      const row = await this.loadApprovalInTx(tx, id);
      auditTitle = row.title;
      if (row.applicantId !== userId) {
        throw new ForbiddenException('只有申请人可以撤回');
      }
      if (row.status !== 'pending') {
        throw new BadRequestException('这张申请已经结束');
      }

      await tx.approvalStep.updateMany({
        where: {
          approvalId: row.id,
          status: { in: ['pending', 'waiting'] },
        },
        data: { status: 'cancelled' },
      });

      const activeOrWaitingStepIds = row.steps
        .filter((s) => s.status === 'pending' || s.status === 'waiting')
        .map((s) => s.id);
      if (activeOrWaitingStepIds.length > 0) {
        await tx.approvalAssignee.updateMany({
          where: {
            stepId: { in: activeOrWaitingStepIds },
            status: 'pending',
          },
          data: { status: 'skipped', decidedAt: now },
        });
      }

      await this.finalizePendingApproval(tx, id, {
        status: 'cancelled',
        decidedAt: now,
      });

      await tx.approvalActionLog.create({
        data: {
          approvalId: row.id,
          actorId: userId,
          action: 'cancel',
          comment: '',
        },
      });

      return tx.approval.findUniqueOrThrow({
        where: { id },
        include: approvalInclude,
      });
    });

    await this.audit.write(
      userId,
      'approval.cancel',
      'approval',
      id,
      `撤回了审批「${auditTitle}」`,
    );
    return this.toView(updated);
  }

  private normalizeCreateSteps(input: CreateApprovalInput): NormalizedStep[] {
    if (input.steps !== undefined) {
      if (!Array.isArray(input.steps) || input.steps.length === 0) {
        throw new BadRequestException('请至少配置一个审批节点');
      }
      return input.steps.map((step) => {
        const approverIds = Array.from(new Set(step.approverIds));
        if (approverIds.length === 0) {
          throw new BadRequestException('每个审批节点至少需要一名审批人');
        }
        return {
          name: step.name?.trim() ?? '',
          mode: step.mode ?? 'single',
          approverIds,
        };
      });
    }

    if (input.approverId) {
      return [
        {
          name: '',
          mode: 'single',
          approverIds: [input.approverId],
        },
      ];
    }

    throw new BadRequestException('请指定审批人或审批流程');
  }

  private async loadApprovalOrThrow(id: string): Promise<ApprovalRow> {
    return this.loadApprovalInTx(this.prisma, id);
  }

  private async loadApprovalInTx(
    tx: Prisma.TransactionClient | PrismaService,
    id: string,
  ): Promise<ApprovalRow> {
    const row = await tx.approval.findUnique({
      where: { id },
      include: approvalInclude,
    });
    if (!row) throw new NotFoundException('申请不存在');
    return row;
  }

  /** Serialize approval mutations. Unit-test mocks may omit `$queryRaw`. */
  private async lockApprovalRow(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<void> {
    const queryRaw = (tx as { $queryRaw?: unknown }).$queryRaw;
    if (typeof queryRaw !== 'function') return;
    // approvals.id is Prisma String (Postgres text). Casting the bound id to
    // uuid makes the comparison `text = uuid` and Postgres rejects it (42883).
    await tx.$queryRaw`SELECT id FROM approvals WHERE id = ${id} FOR UPDATE`;
  }

  private async claimPendingAssignee(
    tx: Prisma.TransactionClient,
    assigneeId: string,
    data: {
      status: 'approved' | 'rejected' | 'delegated';
      comment: string;
      decidedAt: Date;
    },
  ): Promise<void> {
    const claimed = await tx.approvalAssignee.updateMany({
      where: { id: assigneeId, status: 'pending' },
      data,
    });
    if (claimed.count !== 1) {
      throw new ConflictException('审批状态已变化，请刷新后重试');
    }
  }

  private async advanceWaitingStep(
    tx: Prisma.TransactionClient,
    stepId: string,
  ): Promise<void> {
    const advanced = await tx.approvalStep.updateMany({
      where: { id: stepId, status: 'waiting' },
      data: { status: 'pending' },
    });
    if (advanced.count !== 1) {
      throw new ConflictException('审批节点状态已变化，请刷新后重试');
    }
  }

  private async finalizePendingApproval(
    tx: Prisma.TransactionClient,
    id: string,
    data: Prisma.ApprovalUpdateManyMutationInput,
  ): Promise<void> {
    const finalized = await tx.approval.updateMany({
      where: { id, status: 'pending' },
      data,
    });
    if (finalized.count !== 1) {
      throw new ConflictException('审批状态已变化，请刷新后重试');
    }
  }

  private requireActivePendingAssignee(row: ApprovalRow, userId: string) {
    const activeStep = row.steps.find((s) => s.status === 'pending');
    if (!activeStep) {
      throw new ForbiddenException('只有当前节点的待审批人可以处理');
    }
    const myAssignee = activeStep.assignees.find(
      (a) => a.userId === userId && a.status === 'pending',
    );
    if (!myAssignee) {
      throw new ForbiddenException('只有当前节点的待审批人可以处理');
    }
    return { activeStep, myAssignee };
  }

  private async ensureVisible(
    id: string,
    userId: string,
  ): Promise<ApprovalRow> {
    const row = await this.loadApprovalOrThrow(id);
    const isParticipant =
      row.applicantId === userId ||
      row.approverId === userId ||
      row.steps.some((step) =>
        step.assignees.some((assignee) => assignee.userId === userId),
      );
    if (isParticipant) return row;

    if (await this.isAdmin(userId)) return row;
    throw new ForbiddenException('无权查看这张申请');
  }

  private async isAdmin(userId: string): Promise<boolean> {
    const link = await this.prisma.userRole.findFirst({
      where: { userId, role: { code: 'admin' } },
      select: { roleId: true },
    });
    return Boolean(link);
  }

  private notifyApplicant(
    row: {
      id: string;
      type: ApprovalType;
      title: string;
      applicantId: string;
    },
    actorId: string,
    type: string,
    verb: string,
  ) {
    if (row.applicantId === actorId) return Promise.resolve();
    const label = APPROVAL_TYPE_LABEL[row.type];
    return this.notifications.notify([
      {
        userId: row.applicantId,
        type,
        title: `${verb}：${label}「${row.title}」`,
        link: `/approvals?id=${row.id}`,
        targetKey: row.id,
      },
    ]);
  }

  private toView(row: ApprovalRow) {
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      content: row.content,
      startDate: row.startDate,
      endDate: row.endDate,
      status: row.status,
      comment: row.comment,
      decidedAt: row.decidedAt,
      currentStepOrder: row.currentStepOrder,
      createdAt: row.createdAt,
      applicant: row.applicant,
      approver: row.approver,
      steps: row.steps.map((step) => ({
        id: step.id,
        stepOrder: step.stepOrder,
        name: step.name,
        mode: step.mode,
        status: step.status,
        assignees: step.assignees.map((assignee) => ({
          id: assignee.id,
          userId: assignee.userId,
          delegatedFromId: assignee.delegatedFromId,
          delegatedFrom: assignee.delegatedFrom,
          status: assignee.status,
          comment: assignee.comment,
          decidedAt: assignee.decidedAt,
          user: assignee.user,
        })),
      })),
      actionLogs: row.actionLogs.map((log) => ({
        id: log.id,
        stepId: log.stepId,
        action: log.action,
        comment: log.comment,
        meta: log.meta,
        createdAt: log.createdAt,
        actor: log.actor,
      })),
    };
  }
}
