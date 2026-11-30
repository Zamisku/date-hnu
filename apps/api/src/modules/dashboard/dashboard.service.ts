import { BadRequestException, Injectable } from '@nestjs/common';
import { isProjectOverdue, isTaskOverdue } from '../../common/progress';
import { userCanViewAll } from '../../common/view-all';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async get(userId: string) {
    const viewAll = await userCanViewAll(this.prisma, userId);
    const visible = await this.prisma.project.findMany({
      where: viewAll ? {} : { members: { some: { userId } } },
      select: { id: true },
    });
    await this.notifications.ensureForProjects(visible.map((p) => p.id));

    const mine = await this.prisma.task.findMany({
      where: { assigneeId: userId, status: { notIn: ['done', 'closed'] } },
      select: { status: true, dueDate: true },
    });
    const awaitingMyAcceptance = await this.prisma.task.count({
      where: {
        status: 'review',
        project: { members: { some: { userId, projectRole: 'owner' } } },
      },
    });

    const result: {
      myOpenTasks: number;
      myOverdueTasks: number;
      awaitingMyAcceptance: number;
      unreadAnnouncements: number;
      pendingApprovals: number;
      personalOpenTasks: number;
      unreadMessages: number;
      unreadReports: number;
      activeProjects?: number;
      overdueProjects?: number;
      openBounties?: number;
    } = {
      myOpenTasks: mine.length,
      myOverdueTasks: mine.filter((t) => isTaskOverdue(t)).length,
      awaitingMyAcceptance,
      unreadAnnouncements: await this.unreadAnnouncements(userId),
      pendingApprovals: await this.prisma.approval.count({
        where: { approverId: userId, status: 'pending' },
      }),
      personalOpenTasks: await this.prisma.personalTask.count({
        where: { ownerId: userId, status: { not: 'done' } },
      }),
      unreadMessages: await this.prisma.message.count({
        where: {
          readAt: null,
          senderId: { not: userId },
          conversation: { OR: [{ userLowId: userId }, { userHighId: userId }] },
        },
      }),
      unreadReports: await this.prisma.report.count({
        where: { recipientId: userId, readAt: null },
      }),
    };

    if (viewAll) {
      const projects = await this.prisma.project.findMany({
        select: { status: true, endDate: true },
      });
      result.activeProjects = projects.filter(
        (p) => p.status === 'active',
      ).length;
      result.overdueProjects = projects.filter((p) =>
        isProjectOverdue(p),
      ).length;
      result.openBounties = await this.prisma.bounty.count({
        where: { status: 'open' },
      });
    }
    return result;
  }

  async tasks(userId: string, bucket: string) {
    const select = {
      id: true,
      title: true,
      status: true,
      dueDate: true,
      project: { select: { id: true, name: true } },
    } as const;
    if (bucket === 'acceptance') {
      const rows = await this.prisma.task.findMany({
        where: {
          status: 'review',
          project: { members: { some: { userId, projectRole: 'owner' } } },
        },
        select,
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map((t) => ({ ...t, overdue: isTaskOverdue(t) }));
    }
    if (bucket !== 'open' && bucket !== 'overdue') {
      throw new BadRequestException(
        'bucket 只能是 open、overdue 或 acceptance',
      );
    }
    const rows = await this.prisma.task.findMany({
      where: { assigneeId: userId, status: { notIn: ['done', 'closed'] } },
      select,
      orderBy: { dueDate: 'asc' },
    });
    const mapped = rows.map((t) => ({ ...t, overdue: isTaskOverdue(t) }));
    return bucket === 'overdue' ? mapped.filter((t) => t.overdue) : mapped;
  }

  private async unreadAnnouncements(userId: string) {
    const [total, read] = await Promise.all([
      this.prisma.announcement.count(),
      this.prisma.announcementRead.count({ where: { userId } }),
    ]);
    return Math.max(0, total - read);
  }
}
