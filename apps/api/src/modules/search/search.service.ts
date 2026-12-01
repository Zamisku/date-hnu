import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { userCanViewAll } from '../../common/view-all';
import { PrismaService } from '../../prisma/prisma.service';

const TAKE = 8;

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(userId: string, raw: string) {
    const q = raw.trim().slice(0, 40);
    if (!q) throw new BadRequestException('请输入关键词');
    const contains: Prisma.StringFilter = { contains: q, mode: 'insensitive' };
    const [viewAll, permissions] = await Promise.all([
      userCanViewAll(this.prisma, userId),
      this.permissionCodes(userId),
    ]);
    const projectWhere: Prisma.ProjectWhereInput = viewAll
      ? {}
      : { members: { some: { userId } } };
    const documentAccessWhere: Prisma.DocumentWhereInput = viewAll
      ? {}
      : {
          OR: [
            { projectId: null },
            { project: { members: { some: { userId } } } },
          ],
        };

    const [
      users,
      projects,
      tasks,
      announcements,
      personalTasks,
      messages,
      githubDocuments,
      localDocuments,
    ] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          status: 'active',
          OR: [
            { username: contains },
            { email: contains },
            { studentNo: contains },
          ],
        },
        select: { id: true, username: true, email: true },
        take: TAKE,
        orderBy: { username: 'asc' },
      }),
      this.prisma.project.findMany({
        where: { AND: [projectWhere, { name: contains }] },
        select: { id: true, name: true },
        take: TAKE,
        orderBy: { name: 'asc' },
      }),
      this.prisma.task.findMany({
        where: { title: contains, project: projectWhere },
        select: {
          id: true,
          title: true,
          project: { select: { id: true, name: true } },
        },
        take: TAKE,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.announcement.findMany({
        where: { OR: [{ title: contains }, { content: contains }] },
        select: { id: true, title: true },
        take: TAKE,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.personalTask.findMany({
        where: { ownerId: userId, title: contains },
        select: { id: true, title: true },
        take: TAKE,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.message.findMany({
        where: {
          body: contains,
          conversation: { members: { some: { userId } } },
        },
        select: {
          body: true,
          conversationId: true,
          sender: { select: { id: true, username: true } },
          conversation: {
            select: {
              type: true,
              name: true,
              userLow: { select: { id: true, username: true } },
              userHigh: { select: { id: true, username: true } },
            },
          },
        },
        take: TAKE,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.project.findMany({
        where: {
          AND: [
            projectWhere,
            { githubRepo: { not: '' } },
            { OR: [{ name: contains }, { githubRepo: contains }] },
          ],
        },
        select: { id: true, name: true, githubRepo: true },
        take: TAKE,
        orderBy: { name: 'asc' },
      }),
      this.prisma.document.findMany({
        where: {
          AND: [
            documentAccessWhere,
            { OR: [{ title: contains }, { content: contains }] },
          ],
        },
        select: { id: true, title: true, projectId: true },
        take: TAKE,
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    const approvals = permissions.has('approval.submit')
      ? await this.prisma.approval.findMany({
          where: {
            title: contains,
            OR: [
              { applicantId: userId },
              { approverId: userId },
              {
                steps: {
                  some: {
                    assignees: { some: { userId } },
                  },
                },
              },
            ],
          },
          select: { id: true, title: true },
          take: TAKE,
          orderBy: { createdAt: 'desc' },
        })
      : [];
    const reports = permissions.has('report.submit')
      ? await this.prisma.report.findMany({
          where: {
            title: contains,
            OR: [{ authorId: userId }, { recipientId: userId }],
          },
          select: { id: true, title: true },
          take: TAKE,
          orderBy: { createdAt: 'desc' },
        })
      : [];

    return {
      users,
      projects,
      tasks,
      announcements,
      approvals,
      reports,
      personalTasks,
      messages: messages.map((row) => {
        let username = row.sender?.username ?? '群聊';
        if (row.conversation.type === 'group') {
          username = row.conversation.name || row.sender?.username || '群聊';
        } else if (row.conversation.userLow && row.conversation.userHigh) {
          const other =
            row.conversation.userLow.id === userId
              ? row.conversation.userHigh
              : row.conversation.userLow;
          username = other.username;
        }
        return {
          conversationId: row.conversationId,
          username,
          body: row.body.length > 80 ? `${row.body.slice(0, 80)}…` : row.body,
        };
      }),
      documents: [...githubDocuments, ...localDocuments],
    };
  }

  private async permissionCodes(userId: string) {
    const links = await this.prisma.userRole.findMany({
      where: { userId },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });
    return new Set(
      links.flatMap((link) =>
        link.role.permissions.map((item) => item.permission.code),
      ),
    );
  }
}
