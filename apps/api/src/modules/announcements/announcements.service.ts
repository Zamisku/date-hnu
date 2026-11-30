import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string) {
    const rows = await this.prisma.announcement.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        author: { select: { id: true, username: true } },
        reads: { where: { userId }, select: { userId: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      content: row.content,
      createdAt: row.createdAt,
      author: row.author,
      unread: row.reads.length === 0,
    }));
  }

  async get(id: string, userId: string) {
    const row = await this.prisma.announcement.findUnique({
      where: { id },
      include: { author: { select: { id: true, username: true } } },
    });
    if (!row) throw new NotFoundException('公告不存在');
    await this.prisma.announcementRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId } },
      update: {},
      create: { announcementId: id, userId },
    });
    return { ...row, unread: false };
  }

  async create(authorId: string, input: { title: string; content?: string }) {
    const row = await this.prisma.announcement.create({
      data: { title: input.title, content: input.content ?? '', authorId },
      include: { author: { select: { id: true, username: true } } },
    });
    await this.prisma.announcementRead.create({
      data: { announcementId: row.id, userId: authorId },
    });
    await this.audit.write(
      authorId,
      'announcement.create',
      'announcement',
      row.id,
      `发布了公告「${row.title}」`,
    );
    return { ...row, unread: false };
  }

  async remove(id: string, userId: string) {
    const row = await this.prisma.announcement.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('公告不存在');
    if (row.authorId !== userId && !(await this.canManageUsers(userId))) {
      throw new ForbiddenException('只有发布人或用户管理员可以删除公告');
    }
    await this.prisma.announcement.delete({ where: { id } });
    return { ok: true };
  }

  private async canManageUsers(userId: string) {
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
    return links.some((l) =>
      l.role.permissions.some((p) => p.permission.code === 'user.manage'),
    );
  }
}
