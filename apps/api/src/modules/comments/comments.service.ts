import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { userCanViewAll } from '../../common/view-all';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { USERNAME_MENTION } from '../users/dto';

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async list(taskId: string, userId: string) {
    await this.load(taskId, userId);
    return this.prisma.comment.findMany({
      where: { taskId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        content: true,
        createdAt: true,
        author: { select: { id: true, username: true } },
      },
    });
  }

  async create(taskId: string, userId: string, content: string) {
    const { task, role } = await this.load(taskId, userId);
    if (role !== 'owner' && role !== 'member') {
      throw new ForbiddenException('只有项目负责人或成员可以评论');
    }
    const text = content.trim();
    if (!text) throw new BadRequestException('评论不能为空');

    const comment = await this.prisma.comment.create({
      data: { taskId, authorId: userId, content: text },
      select: {
        id: true,
        content: true,
        createdAt: true,
        author: { select: { id: true, username: true } },
      },
    });

    const mentioned = new Set<string>();
    for (const match of text.matchAll(USERNAME_MENTION)) mentioned.add(match[1]);
    const targets = task.project.members.filter(
      (m) => mentioned.has(m.user.username) && m.userId !== userId,
    );
    await this.notifications.notify(
      targets.map((m) => ({
        userId: m.userId,
        type: 'comment.mention',
        title: `${comment.author.username} 在任务「${task.title}」中提到了你`,
        link: `/projects/${task.projectId}?task=${task.id}`,
        targetKey: comment.id,
      })),
    );
    await this.audit.write(
      userId,
      'comment.create',
      'comment',
      comment.id,
      `在任务「${task.title}」下发表了评论`,
    );
    return comment;
  }

  private async load(taskId: string, userId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        projectId: true,
        project: {
          select: {
            members: {
              select: {
                userId: true,
                projectRole: true,
                user: { select: { username: true } },
              },
            },
          },
        },
      },
    });
    if (!task) throw new NotFoundException('任务不存在');
    const member = task.project.members.find((m) => m.userId === userId);
    if (!member && !(await userCanViewAll(this.prisma, userId))) {
      throw new ForbiddenException('无权查看该任务');
    }
    return { task, role: member?.projectRole ?? null };
  }
}
