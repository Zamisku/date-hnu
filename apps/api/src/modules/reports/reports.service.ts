import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { calendarDate } from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

const reportInclude = {
  author: { select: { id: true, username: true } },
  recipient: { select: { id: true, username: true } },
} satisfies Prisma.ReportInclude;

const recipientWhere = {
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
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  recipients(userId: string) {
    return this.prisma.user.findMany({
      where: { ...recipientWhere, id: { not: userId } },
      select: {
        id: true,
        username: true,
        department: { select: { name: true } },
      },
      orderBy: { username: 'asc' },
    });
  }

  async list(userId: string, scope: string) {
    if (scope !== 'mine' && scope !== 'inbox')
      throw new BadRequestException('scope 只能是 mine 或 inbox');
    const rows = await this.prisma.report.findMany({
      where: scope === 'mine' ? { authorId: userId } : { recipientId: userId },
      include: reportInclude,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => this.toView(row));
  }

  async get(id: string, userId: string) {
    const row = await this.prisma.report.findUnique({
      where: { id },
      include: reportInclude,
    });
    if (!row) throw new NotFoundException('汇报不存在');
    if (row.authorId !== userId && row.recipientId !== userId)
      throw new ForbiddenException('无权查看这份汇报');
    if (row.recipientId === userId && !row.readAt) {
      const read = await this.prisma.report.update({
        where: { id },
        data: { readAt: new Date() },
        include: reportInclude,
      });
      return this.toView(read);
    }
    return this.toView(row);
  }

  async create(
    userId: string,
    input: {
      title: string;
      content: string;
      periodStart?: Date;
      periodEnd?: Date;
      recipientId: string;
    },
  ) {
    const title = input.title.trim();
    const content = input.content.trim();
    if (!title || !content) throw new BadRequestException('请填写标题和内容');
    if (input.recipientId === userId)
      throw new BadRequestException('不能把汇报交给自己');
    if (
      input.periodStart &&
      input.periodEnd &&
      calendarDate(input.periodEnd) < calendarDate(input.periodStart)
    ) {
      throw new BadRequestException('结束日期不能早于开始日期');
    }
    const recipient = await this.prisma.user.findFirst({
      where: { ...recipientWhere, id: input.recipientId },
      select: { id: true, username: true },
    });
    if (!recipient)
      throw new BadRequestException('请选择在职的教师或实验室管理员');
    const created = await this.prisma.report.create({
      data: {
        title,
        content,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        authorId: userId,
        recipientId: recipient.id,
      },
      include: reportInclude,
    });
    await this.notifications.notify([
      {
        userId: recipient.id,
        type: 'report.received',
        title: `收到汇报「${created.title}」`,
        link: `/reports?id=${created.id}`,
        targetKey: created.id,
      },
    ]);
    await this.audit.write(
      userId,
      'report.create',
      'report',
      created.id,
      `提交了汇报「${created.title}」，接收人 ${recipient.username}`,
    );
    return this.toView(created);
  }

  private toView(
    row: Prisma.ReportGetPayload<{ include: typeof reportInclude }>,
  ) {
    return {
      id: row.id,
      title: row.title,
      content: row.content,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      readAt: row.readAt,
      createdAt: row.createdAt,
      author: row.author,
      recipient: row.recipient,
    };
  }
}
