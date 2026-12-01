import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  isMilestoneOverdue,
  isProjectOverdue,
  isTaskOverdue,
  milestonePercent,
} from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { UpdateEmailPreferencesDto } from './dto';

export interface NotifyInput {
  userId: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  targetKey: string;
}

export interface EmailPreferencesView {
  enabled: boolean;
  taskAssigned: boolean;
  approvalPending: boolean;
  approvalResult: boolean;
  overdueReminder: boolean;
  reportReceived: boolean;
  announcement: boolean;
}

type EmailPrefKey = keyof Omit<EmailPreferencesView, 'enabled'>;

const emailPrefSelect = {
  enabled: true,
  taskAssigned: true,
  approvalPending: true,
  approvalResult: true,
  overdueReminder: true,
  reportReceived: true,
  announcement: true,
} as const;

const DEFAULT_EMAIL_PREFERENCES: EmailPreferencesView = {
  enabled: true,
  taskAssigned: true,
  approvalPending: true,
  approvalResult: true,
  overdueReminder: true,
  reportReceived: true,
  announcement: true,
};

const NOTIFICATION_EMAIL_PREF_MAP: Record<string, EmailPrefKey | null> = {
  'task.assigned': 'taskAssigned',
  'task.review': 'taskAssigned',
  'task.rejected': 'taskAssigned',
  'task.accepted': 'taskAssigned',
  'approval.pending': 'approvalPending',
  'approval.delegated': 'approvalPending',
  'approval.add_sign': 'approvalPending',
  'approval.approved': 'approvalResult',
  'approval.rejected': 'approvalResult',
  'overdue.task': 'overdueReminder',
  'overdue.milestone': 'overdueReminder',
  'overdue.project': 'overdueReminder',
  'report.received': 'reportReceived',
  announcement: 'announcement',
  'announcement.created': 'announcement',
  'announcement.published': 'announcement',
  'chat.message': null,
  'comment.mention': null,
  'bounty.claimed': null,
};

function resolveEmailPrefKey(type: string): EmailPrefKey | null {
  if (Object.prototype.hasOwnProperty.call(NOTIFICATION_EMAIL_PREF_MAP, type)) {
    return NOTIFICATION_EMAIL_PREF_MAP[type];
  }
  if (type.startsWith('overdue.')) return 'overdueReminder';
  if (type.startsWith('task.')) return 'taskAssigned';
  if (type.startsWith('announcement')) return 'announcement';
  return null;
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
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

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

    const created = await this.prisma.notification.createManyAndReturn({
      data: fresh.map((n) => ({
        userId: n.userId,
        type: n.type,
        title: n.title,
        body: n.body ?? '',
        link: n.link ?? '',
        targetKey: n.targetKey,
      })),
      select: {
        userId: true,
        ...notificationSelect,
      },
    });

    for (const row of created) {
      this.realtime?.emitToUser(row.userId, 'notification:new', {
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        link: row.link,
        readAt: row.readAt ? row.readAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      });
    }

    try {
      await this.dispatchEmails(fresh);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to dispatch notification emails: ${msg}`);
    }
  }

  private async dispatchEmails(fresh: NotifyInput[]) {
    const emailable = fresh.filter(
      (item) => resolveEmailPrefKey(item.type) !== null,
    );
    if (emailable.length === 0) return;

    const userIds = Array.from(new Set(emailable.map((n) => n.userId)));
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds }, status: 'active' },
      select: {
        id: true,
        email: true,
        username: true,
        emailPreference: { select: emailPrefSelect },
      },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));

    const webOrigin = (
      process.env.WEB_ORIGIN ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');

    const tasks: Array<Promise<unknown>> = [];
    for (const n of emailable) {
      const user = userMap.get(n.userId);
      if (!user || !user.email) continue;
      const prefKey = resolveEmailPrefKey(n.type);
      if (!prefKey) continue;
      const prefs = user.emailPreference ?? DEFAULT_EMAIL_PREFERENCES;
      if (!prefs.enabled || !prefs[prefKey]) continue;

      const linkPath = n.link
        ? n.link.startsWith('/')
          ? n.link
          : `/${n.link}`
        : '';
      const fullLink = `${webOrigin}${linkPath}`;
      const subject = `[项目管理平台] ${n.title}`;
      const text = [
        `您好 ${user.username}：`,
        '',
        n.title,
        ...(n.body ? [n.body] : []),
        '',
        `查看详情：${fullLink}`,
      ].join('\n');

      tasks.push(
        this.email.sendMail({
          to: user.email,
          subject,
          text,
          type: n.type,
          userId: user.id,
        }),
      );
    }

    if (tasks.length > 0) {
      const results = await Promise.allSettled(tasks);
      for (const result of results) {
        if (result.status === 'rejected') {
          const msg =
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason);
          this.logger.warn(`Notification email delivery rejected: ${msg}`);
        }
      }
    }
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

  async getEmailPreferences(userId: string): Promise<EmailPreferencesView> {
    const row = await this.prisma.emailPreference.findUnique({
      where: { userId },
      select: emailPrefSelect,
    });
    return row ?? { ...DEFAULT_EMAIL_PREFERENCES };
  }

  updateEmailPreferences(
    userId: string,
    dto: UpdateEmailPreferencesDto,
  ): Promise<EmailPreferencesView> {
    return this.prisma.emailPreference.upsert({
      where: { userId },
      create: {
        userId,
        enabled: dto.enabled ?? true,
        taskAssigned: dto.taskAssigned ?? true,
        approvalPending: dto.approvalPending ?? true,
        approvalResult: dto.approvalResult ?? true,
        overdueReminder: dto.overdueReminder ?? true,
        reportReceived: dto.reportReceived ?? true,
        announcement: dto.announcement ?? true,
      },
      update: {
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.taskAssigned !== undefined
          ? { taskAssigned: dto.taskAssigned }
          : {}),
        ...(dto.approvalPending !== undefined
          ? { approvalPending: dto.approvalPending }
          : {}),
        ...(dto.approvalResult !== undefined
          ? { approvalResult: dto.approvalResult }
          : {}),
        ...(dto.overdueReminder !== undefined
          ? { overdueReminder: dto.overdueReminder }
          : {}),
        ...(dto.reportReceived !== undefined
          ? { reportReceived: dto.reportReceived }
          : {}),
        ...(dto.announcement !== undefined
          ? { announcement: dto.announcement }
          : {}),
      },
      select: emailPrefSelect,
    });
  }

  getEmailStatus() {
    return this.email.getStatus();
  }

  async sendTestEmail(userId: string, to?: string) {
    let recipient = to?.trim();
    if (!recipient) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (!user) throw new NotFoundException('用户不存在');
      recipient = user.email;
    }
    return this.email.sendMail({
      to: recipient,
      subject: '[项目管理平台] 邮件通知测试',
      text: '这是一封来自项目管理平台的 SMTP 测试邮件。如果您收到此邮件，说明邮件通知服务已配置成功。',
      type: 'email.test',
      userId,
    });
  }
}
