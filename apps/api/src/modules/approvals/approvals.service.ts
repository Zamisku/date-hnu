import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApprovalType, Prisma } from '@prisma/client';
import { calendarDate } from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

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
} satisfies Prisma.ApprovalInclude;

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
    if (scope !== 'mine' && scope !== 'inbox') {
      throw new BadRequestException('scope 只能是 mine 或 inbox');
    }
    const rows = await this.prisma.approval.findMany({
      where:
        scope === 'mine' ? { applicantId: userId } : { approverId: userId },
      include: approvalInclude,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => this.toView(row));
  }

  async get(id: string, userId: string) {
    const row = await this.ensureVisible(id, userId);
    return this.toView(row);
  }

  async create(
    userId: string,
    input: {
      type: ApprovalType;
      title: string;
      content?: string;
      startDate?: Date;
      endDate?: Date;
      approverId: string;
    },
  ) {
    const title = input.title.trim();
    if (!title) throw new BadRequestException('请填写标题');
    if (input.approverId === userId)
      throw new BadRequestException('不能把申请交给自己');
    if (
      input.startDate &&
      input.endDate &&
      calendarDate(input.endDate) < calendarDate(input.startDate)
    ) {
      throw new BadRequestException('结束日期不能早于开始日期');
    }
    const approver = await this.prisma.user.findFirst({
      where: { ...reviewerWhere, id: input.approverId },
      select: { id: true, username: true },
    });
    if (!approver)
      throw new BadRequestException('请选择在职的教师或实验室管理员');

    const created = await this.prisma.approval.create({
      data: {
        type: input.type,
        title,
        content: input.content?.trim() ?? '',
        startDate: input.startDate,
        endDate: input.endDate,
        applicantId: userId,
        approverId: approver.id,
      },
      include: approvalInclude,
    });
    const label = APPROVAL_TYPE_LABEL[created.type];
    await this.notifications.notify([
      {
        userId: approver.id,
        type: 'approval.pending',
        title: `待审批：${label}「${created.title}」`,
        link: `/approvals?id=${created.id}`,
        targetKey: created.id,
      },
    ]);
    await this.audit.write(
      userId,
      'approval.create',
      'approval',
      created.id,
      `提交了${label}「${created.title}」，审批人 ${approver.username}`,
    );
    return this.toView(created);
  }

  async approve(id: string, userId: string, comment?: string) {
    const row = await this.ensurePendingForApprover(id, userId);
    const updated = await this.prisma.approval.update({
      where: { id },
      data: {
        status: 'approved',
        comment: comment?.trim() ?? '',
        decidedAt: new Date(),
      },
      include: approvalInclude,
    });
    await this.notifyApplicant(updated, 'approval.approved', '已通过');
    await this.audit.write(
      userId,
      'approval.approve',
      'approval',
      id,
      `通过了审批「${row.title}」`,
    );
    return this.toView(updated);
  }

  async reject(id: string, userId: string, comment: string) {
    const note = comment.trim();
    if (!note) throw new BadRequestException('退回时请填写原因');
    const row = await this.ensurePendingForApprover(id, userId);
    const updated = await this.prisma.approval.update({
      where: { id },
      data: { status: 'rejected', comment: note, decidedAt: new Date() },
      include: approvalInclude,
    });
    await this.notifyApplicant(updated, 'approval.rejected', '已退回');
    await this.audit.write(
      userId,
      'approval.reject',
      'approval',
      id,
      `退回了审批「${row.title}」`,
    );
    return this.toView(updated);
  }

  async cancel(id: string, userId: string) {
    const row = await this.prisma.approval.findUnique({
      where: { id },
      include: approvalInclude,
    });
    if (!row) throw new NotFoundException('申请不存在');
    if (row.applicantId !== userId)
      throw new ForbiddenException('只有申请人可以撤回');
    if (row.status !== 'pending')
      throw new BadRequestException('这张申请已经结束');
    const updated = await this.prisma.approval.update({
      where: { id },
      data: { status: 'cancelled', decidedAt: new Date() },
      include: approvalInclude,
    });
    await this.audit.write(
      userId,
      'approval.cancel',
      'approval',
      id,
      `撤回了审批「${row.title}」`,
    );
    return this.toView(updated);
  }

  private async ensurePendingForApprover(id: string, userId: string) {
    const row = await this.prisma.approval.findUnique({
      where: { id },
      include: approvalInclude,
    });
    if (!row) throw new NotFoundException('申请不存在');
    if (row.approverId !== userId)
      throw new ForbiddenException('只有指定的审批人可以处理');
    if (row.status !== 'pending')
      throw new BadRequestException('这张申请已经结束');
    return row;
  }

  private async ensureVisible(id: string, userId: string) {
    const row = await this.prisma.approval.findUnique({
      where: { id },
      include: approvalInclude,
    });
    if (!row) throw new NotFoundException('申请不存在');
    if (row.applicantId !== userId && row.approverId !== userId) {
      throw new ForbiddenException('无权查看这张申请');
    }
    return row;
  }

  private notifyApplicant(
    row: {
      id: string;
      type: ApprovalType;
      title: string;
      applicantId: string;
      approverId: string;
    },
    type: string,
    verb: string,
  ) {
    if (row.applicantId === row.approverId) return Promise.resolve();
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

  private toView(
    row: Prisma.ApprovalGetPayload<{ include: typeof approvalInclude }>,
  ) {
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
      createdAt: row.createdAt,
      applicant: row.applicant,
      approver: row.approver,
    };
  }
}
