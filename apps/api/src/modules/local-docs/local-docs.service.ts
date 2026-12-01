import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AttachmentEntityType, Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { userCanViewAll } from '../../common/view-all';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveSafeFilePath } from '../attachments/filename.util';
import { AuditService } from '../audit/audit.service';

const documentSelect = {
  id: true,
  title: true,
  content: true,
  projectId: true,
  authorId: true,
  createdAt: true,
  updatedAt: true,
  author: { select: { id: true, username: true } },
  project: { select: { id: true, name: true } },
} satisfies Prisma.DocumentSelect;

@Injectable()
export class LocalDocsService {
  private readonly logger = new Logger(LocalDocsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string, projectId?: string) {
    if (projectId !== undefined && projectId !== '') {
      if (!isUUID(projectId)) {
        throw new BadRequestException('项目 ID 格式不正确');
      }
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true },
      });
      if (!project) {
        throw new NotFoundException('项目不存在');
      }
      if (!(await this.canReadProject(projectId, userId))) {
        throw new ForbiddenException('无权查看该项目文档');
      }
      return this.prisma.document.findMany({
        where: { projectId },
        select: documentSelect,
        orderBy: { updatedAt: 'desc' },
      });
    }

    const viewAll = await userCanViewAll(this.prisma, userId);
    return this.prisma.document.findMany({
      where: viewAll
        ? undefined
        : {
            OR: [
              { projectId: null },
              { project: { members: { some: { userId } } } },
            ],
          },
      select: documentSelect,
      orderBy: { updatedAt: 'desc' },
    });
  }

  async get(id: string, userId: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      select: documentSelect,
    });
    if (!doc) {
      throw new NotFoundException('文档不存在');
    }
    if (doc.projectId && !(await this.canReadProject(doc.projectId, userId))) {
      throw new ForbiddenException('无权查看该文档');
    }
    return doc;
  }

  async create(
    userId: string,
    input: { title: string; content?: string; projectId?: string | null },
  ) {
    const title = input.title.trim();
    if (!title) {
      throw new BadRequestException('请填写文档标题');
    }

    const projectId = input.projectId ?? null;
    if (projectId) {
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true },
      });
      if (!project) {
        throw new NotFoundException('项目不存在');
      }
      await this.assertProjectWriter(projectId, userId);
    }

    const doc = await this.prisma.document.create({
      data: {
        title,
        content: input.content ?? '',
        projectId,
        authorId: userId,
      },
      select: documentSelect,
    });
    await this.audit.write(
      userId,
      'document.create',
      'document',
      doc.id,
      `创建了文档「${doc.title}」`,
    );
    return doc;
  }

  async update(
    id: string,
    userId: string,
    input: { title?: string; content?: string },
  ) {
    const existing = await this.prisma.document.findUnique({
      where: { id },
      select: { id: true, title: true, projectId: true, authorId: true },
    });
    if (!existing) {
      throw new NotFoundException('文档不存在');
    }

    if (existing.projectId) {
      await this.assertProjectWriter(existing.projectId, userId);
    } else if (existing.authorId !== userId && !(await this.isAdmin(userId))) {
      throw new ForbiddenException('只有文档作者或管理员可以编辑该文档');
    }

    const data: Prisma.DocumentUpdateInput = {};
    if (input.title !== undefined) {
      const title = input.title.trim();
      if (!title) {
        throw new BadRequestException('请填写文档标题');
      }
      data.title = title;
    }
    if (input.content !== undefined) {
      data.content = input.content;
    }

    const updated = await this.prisma.document.update({
      where: { id },
      data,
      select: documentSelect,
    });
    await this.audit.write(
      userId,
      'document.update',
      'document',
      updated.id,
      `更新了文档「${updated.title}」`,
    );
    return updated;
  }

  async remove(id: string, userId: string) {
    const existing = await this.prisma.document.findUnique({
      where: { id },
      select: { id: true, title: true, projectId: true, authorId: true },
    });
    if (!existing) {
      throw new NotFoundException('文档不存在');
    }

    if (existing.projectId) {
      if (existing.authorId !== userId) {
        const member = await this.prisma.projectMember.findUnique({
          where: {
            projectId_userId: { projectId: existing.projectId, userId },
          },
          select: { projectRole: true },
        });
        const isProjectOwner = member?.projectRole === 'owner';
        if (!isProjectOwner && !(await this.isAdmin(userId))) {
          throw new ForbiddenException(
            '只有文档作者、项目负责人或管理员可以删除该文档',
          );
        }
      }
    } else if (existing.authorId !== userId && !(await this.isAdmin(userId))) {
      throw new ForbiddenException('只有文档作者或管理员可以删除该文档');
    }

    await this.removeDocumentAttachments(id);
    await this.prisma.document.delete({ where: { id } });
    await this.audit.write(
      userId,
      'document.delete',
      'document',
      existing.id,
      `删除了文档「${existing.title}」`,
    );
    return { ok: true };
  }

  private uploadsRoot(): string {
    const configured = process.env.UPLOAD_DIR?.trim();
    return configured
      ? path.resolve(configured)
      : path.resolve(process.cwd(), 'uploads');
  }

  private async removeDocumentAttachments(documentId: string) {
    const attachments = await this.prisma.attachment.findMany({
      where: {
        entityType: AttachmentEntityType.document,
        entityId: documentId,
      },
      select: { id: true, storedName: true },
    });
    const root = this.uploadsRoot();
    for (const att of attachments) {
      try {
        await fs.promises.unlink(resolveSafeFilePath(root, att.storedName));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT') {
          this.logger.warn(
            `删除文档附件文件失败 ${att.id}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }
    if (attachments.length > 0) {
      await this.prisma.attachment.deleteMany({
        where: {
          entityType: AttachmentEntityType.document,
          entityId: documentId,
        },
      });
    }
  }

  private async canReadProject(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { projectRole: true },
    });
    if (member) {
      return true;
    }
    return userCanViewAll(this.prisma, userId);
  }

  private async assertProjectWriter(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { projectRole: true },
    });
    if (
      !member ||
      (member.projectRole !== 'owner' && member.projectRole !== 'member')
    ) {
      throw new ForbiddenException('只有项目负责人或成员可以编辑项目文档');
    }
  }

  private async isAdmin(userId: string) {
    const links = await this.prisma.userRole.findMany({
      where: { userId },
      select: {
        role: {
          select: {
            code: true,
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });
    return links.some(
      (link) =>
        link.role.code === 'admin' ||
        link.role.permissions.some((p) => p.permission.code === 'user.manage'),
    );
  }
}
