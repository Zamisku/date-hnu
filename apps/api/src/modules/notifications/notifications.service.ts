import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  isMilestoneOverdue,
  isProjectOverdue,
  isTaskOverdue,
  milestonePercent,
} from '../../common/progress';

export interface NotifyInput {
  userId: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  targetKey: string;
}

const notificationSelect = {
  id: true,
  type: true,
  title: true,
  body: true,
  link: true,
  readAt: true,
  createdAt: true,
} as const;

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 同一用户、同一类型、同一目标已有未读时不再插入。
   * 调用方负责排除「不通知自己」。
   */
  async notify(items: NotifyInput[]) {
    const seen = new Set<string>();
    const unique = items.filter((item) => {
      if (!item.userId) return false;
      const key = `${item.userId}\0${item.type}\0${item.targetKey}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (unique.length === 0) return;

    const existing = await this.prisma.notification.findMany({
      where: {
        readAt: null,
        OR: unique.map((n) => ({
          userId: n.userId,
          type: n.type,
          targetKey: n.targetKey,
        })),
      },
      select: { userId: true, type: true, targetKey: true },
    });
    const have = new Set(
      existing.map((e) => `${e.userId}\0${e.type}\0${e.targetKey}`),
    );
    const fresh = unique.filter(
      (n) => !have.has(`${n.userId}\0${n.type}\0${n.targetKey}`),
    );
    if (fresh.length === 0) return;

    await this.prisma.notification.createMany({
      data: fresh.map((n) => ({
        userId: n.userId,
        type: n.type,
        title: n.title,
        body: n.body ?? '',
        link: n.link ?? '',
        targetKey: n.targetKey,
      })),
    });
  }

  /** 项目列表、详情、仪表盘被请求时补发逾期通知给负责人。 */
  async ensureForProjects(projectIds: string[]) {
    if (projectIds.length === 0) return;
    const projects = await this.prisma.project.findMany({
      where: { id: { in: projectIds } },
      select: {
        id: true,
        name: true,
        status: true,
        endDate: true,
        members: { where: { projectRole: 'owner' }, select: { userId: true } },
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

    const notes: NotifyInput[] = [];
    for (const project of projects) {
      const owners = project.members.map((m) => m.userId);
      const link = `/projects/${project.id}`;
      for (const task of project.tasks) {
        if (!isTaskOverdue(task)) continue;
        for (const userId of owners) {
          notes.push({
            userId,
            type: 'overdue.task',
            title: `任务已逾期：${task.title}`,
            body: project.name,
            link: `${link}?task=${task.id}`,
            targetKey: task.id,
          });
        }
      }
      for (const milestone of project.milestones) {
        const progress = milestonePercent(milestone.tasks);
        if (!isMilestoneOverdue(milestone, progress)) continue;
        for (const userId of owners) {
          notes.push({
            userId,
            type: 'overdue.milestone',
            title: `里程碑已逾期：${milestone.name}`,
            body: project.name,
            link,
            targetKey: milestone.id,
          });
        }
      }
      if (isProjectOverdue(project)) {
        for (const userId of owners) {
          notes.push({
            userId,
            type: 'overdue.project',
            title: `项目已逾期：${project.name}`,
            link,
            targetKey: project.id,
          });
        }
      }
    }
    await this.notify(notes);
  }

  list(userId: string, take: number) {
    const limit = Math.min(Math.max(take, 1), 50);
    return this.prisma.notification.findMany({
      where: { userId },
      select: notificationSelect,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  unreadCount(userId: string) {
    return this.prisma.notification
      .count({ where: { userId, readAt: null } })
      .then((count) => ({ count }));
  }

  async markRead(userId: string, id: string) {
    const row = await this.prisma.notification.findUnique({
      where: { id },
      select: { userId: true, readAt: true },
    });
    if (!row || row.userId !== userId)
      throw new NotFoundException('通知不存在');
    if (row.readAt) {
      return this.prisma.notification.findUniqueOrThrow({
        where: { id },
        select: notificationSelect,
      });
    }
    return this.prisma.notification.update({
      where: { id },
      data: { readAt: new Date() },
      select: notificationSelect,
    });
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }
}
