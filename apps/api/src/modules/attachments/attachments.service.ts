import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { AttachmentEntityType, Prisma, ProjectRole } from '@prisma/client';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { userCanViewAll } from '../../common/view-all';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  buildContentDisposition,
  buildStoredName,
  resolveSafeFilePath,
  sanitizeMimeType,
  sanitizeOriginalName,
} from './filename.util';

export const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024;

const attachmentInclude = {
  uploader: { select: { id: true, username: true } },
} satisfies Prisma.AttachmentInclude;

type AttachmentRow = Prisma.AttachmentGetPayload<{
  include: typeof attachmentInclude;
}>;

export interface UploadedAttachmentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface AttachmentDownloadPayload {
  stream: fs.ReadStream;
  mimeType: string;
  contentDisposition: string;
  size: number;
}

@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    fs.mkdirSync(this.getStorageRoot(), { recursive: true });
  }

  getStorageRoot(): string {
    const configured = process.env.UPLOAD_DIR?.trim();
    return configured
      ? path.resolve(configured)
      : path.resolve(process.cwd(), 'uploads');
  }

  async upload(
    userId: string,
    entityType: AttachmentEntityType,
    entityId: string,
    file: UploadedAttachmentFile | undefined,
  ) {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('请上传附件文件');
    }
    if (
      file.buffer.length > MAX_ATTACHMENT_SIZE ||
      file.size > MAX_ATTACHMENT_SIZE
    ) {
      throw new PayloadTooLargeException('附件大小不能超过 20MB');
    }

    await this.assertCanWriteEntity(entityType, entityId, userId);

    const originalName = sanitizeOriginalName(file.originalname);
    const mimeType = sanitizeMimeType(file.mimetype);
    const storedName = buildStoredName(originalName);
    const storageRoot = this.getStorageRoot();
    fs.mkdirSync(storageRoot, { recursive: true });
    const diskPath = resolveSafeFilePath(storageRoot, storedName);

    await fs.promises.writeFile(diskPath, file.buffer);

    let created: AttachmentRow;
    try {
      created = await this.prisma.attachment.create({
        data: {
          originalName,
          storedName,
          mimeType,
          size: file.buffer.length,
          entityType,
          entityId,
          uploaderId: userId,
        },
        include: attachmentInclude,
      });
    } catch (err) {
      await fs.promises.unlink(diskPath).catch(() => {});
      throw err;
    }

    await this.audit.write(
      userId,
      'attachment.upload',
      'attachment',
      created.id,
      `上传了附件「${created.originalName}」（${created.entityType}）`,
    );

    return this.toView(created);
  }

  async list(
    userId: string,
    entityType: AttachmentEntityType,
    entityId: string,
  ) {
    await this.assertCanReadEntity(entityType, entityId, userId);

    const rows = await this.prisma.attachment.findMany({
      where: { entityType, entityId },
      include: attachmentInclude,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => this.toView(row));
  }

  async prepareDownload(
    id: string,
    userId: string,
  ): Promise<AttachmentDownloadPayload> {
    const att = await this.prisma.attachment.findUnique({
      where: { id },
    });
    if (!att) {
      throw new NotFoundException('附件不存在');
    }

    await this.assertCanReadEntity(att.entityType, att.entityId, userId);

    const diskPath = resolveSafeFilePath(this.getStorageRoot(), att.storedName);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(diskPath);
    } catch {
      throw new NotFoundException('附件文件不存在');
    }
    if (!stat.isFile()) {
      throw new NotFoundException('附件文件不存在');
    }

    return {
      stream: fs.createReadStream(diskPath),
      mimeType: sanitizeMimeType(att.mimeType),
      contentDisposition: buildContentDisposition(att.originalName),
      size: stat.size,
    };
  }

  async remove(id: string, userId: string) {
    const att = await this.prisma.attachment.findUnique({
      where: { id },
    });
    if (!att) {
      throw new NotFoundException('附件不存在');
    }

    const allowed = await this.canDeleteAttachment(att, userId);
    if (!allowed) {
      throw new ForbiddenException('无权删除该附件');
    }

    const diskPath = resolveSafeFilePath(this.getStorageRoot(), att.storedName);

    try {
      await fs.promises.unlink(diskPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(
          `删除附件文件失败 ${att.id} (${diskPath}): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        throw err;
      }
    }

    await this.prisma.attachment.delete({ where: { id: att.id } });

    await this.audit.write(
      userId,
      'attachment.delete',
      'attachment',
      att.id,
      `删除了附件「${att.originalName}」（${att.entityType}）`,
    );

    return { ok: true };
  }

  private async assertCanWriteEntity(
    entityType: AttachmentEntityType,
    entityId: string,
    userId: string,
  ): Promise<void> {
    switch (entityType) {
      case AttachmentEntityType.project: {
        const project = await this.prisma.project.findUnique({
          where: { id: entityId },
          select: { id: true, ownerId: true },
        });
        if (!project) throw new NotFoundException('项目不存在');
        const role = await this.getProjectRole(
          project.id,
          userId,
          project.ownerId,
        );
        if (role !== ProjectRole.owner && role !== ProjectRole.member) {
          throw new ForbiddenException('无权向该项目上传附件');
        }
        return;
      }
      case AttachmentEntityType.task: {
        const task = await this.prisma.task.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            projectId: true,
            project: { select: { ownerId: true } },
          },
        });
        if (!task) throw new NotFoundException('任务不存在');
        const role = await this.getProjectRole(
          task.projectId,
          userId,
          task.project.ownerId,
        );
        if (role !== ProjectRole.owner && role !== ProjectRole.member) {
          throw new ForbiddenException('无权向该任务上传附件');
        }
        return;
      }
      case AttachmentEntityType.document: {
        const doc = await this.prisma.document.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            projectId: true,
            authorId: true,
            project: { select: { ownerId: true } },
          },
        });
        if (!doc) throw new NotFoundException('文档不存在');
        if (doc.projectId) {
          const role = await this.getProjectRole(
            doc.projectId,
            userId,
            doc.project?.ownerId,
          );
          if (role !== ProjectRole.owner && role !== ProjectRole.member) {
            throw new ForbiddenException('无权向该文档上传附件');
          }
          return;
        }
        if (doc.authorId !== userId && !(await this.isAdmin(userId))) {
          throw new ForbiddenException('无权向该文档上传附件');
        }
        return;
      }
      case AttachmentEntityType.report: {
        const report = await this.prisma.report.findUnique({
          where: { id: entityId },
          select: { id: true, authorId: true, recipientId: true },
        });
        if (!report) throw new NotFoundException('汇报不存在');
        if (report.authorId !== userId && report.recipientId !== userId) {
          throw new ForbiddenException('无权向该汇报上传附件');
        }
        return;
      }
      case AttachmentEntityType.approval: {
        const approval = await this.findApprovalParticipants(entityId);
        if (!approval) throw new NotFoundException('审批不存在');
        if (!this.isApprovalParticipant(approval, userId)) {
          throw new ForbiddenException('无权向该审批上传附件');
        }
        return;
      }
    }
  }

  private async assertCanReadEntity(
    entityType: AttachmentEntityType,
    entityId: string,
    userId: string,
  ): Promise<void> {
    switch (entityType) {
      case AttachmentEntityType.project: {
        const project = await this.prisma.project.findUnique({
          where: { id: entityId },
          select: { id: true, ownerId: true },
        });
        if (!project) throw new NotFoundException('项目不存在');
        const allowed = await this.canReadProject(
          project.id,
          userId,
          project.ownerId,
        );
        if (!allowed) {
          throw new ForbiddenException('无权查看该项目附件');
        }
        return;
      }
      case AttachmentEntityType.task: {
        const task = await this.prisma.task.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            projectId: true,
            project: { select: { ownerId: true } },
          },
        });
        if (!task) throw new NotFoundException('任务不存在');
        const allowed = await this.canReadProject(
          task.projectId,
          userId,
          task.project.ownerId,
        );
        if (!allowed) {
          throw new ForbiddenException('无权查看该任务附件');
        }
        return;
      }
      case AttachmentEntityType.document: {
        const doc = await this.prisma.document.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            projectId: true,
            project: { select: { ownerId: true } },
          },
        });
        if (!doc) throw new NotFoundException('文档不存在');
        if (!doc.projectId) {
          return;
        }
        const allowed = await this.canReadProject(
          doc.projectId,
          userId,
          doc.project?.ownerId,
        );
        if (!allowed) {
          throw new ForbiddenException('无权查看该文档附件');
        }
        return;
      }
      case AttachmentEntityType.report: {
        const report = await this.prisma.report.findUnique({
          where: { id: entityId },
          select: { id: true, authorId: true, recipientId: true },
        });
        if (!report) throw new NotFoundException('汇报不存在');
        if (report.authorId !== userId && report.recipientId !== userId) {
          throw new ForbiddenException('无权查看该汇报附件');
        }
        return;
      }
      case AttachmentEntityType.approval: {
        const approval = await this.findApprovalParticipants(entityId);
        if (!approval) throw new NotFoundException('审批不存在');
        if (!this.isApprovalParticipant(approval, userId)) {
          throw new ForbiddenException('无权查看该审批附件');
        }
        return;
      }
    }
  }

  private async canDeleteAttachment(
    att: {
      uploaderId: string;
      entityType: AttachmentEntityType;
      entityId: string;
    },
    userId: string,
  ): Promise<boolean> {
    if (await this.isAdmin(userId)) {
      return true;
    }

    const projectInfo = await this.resolveProjectForEntity(
      att.entityType,
      att.entityId,
    );
    if (projectInfo) {
      const role = await this.getProjectRole(
        projectInfo.projectId,
        userId,
        projectInfo.ownerId,
      );
      if (role === ProjectRole.owner) {
        return true;
      }
      return att.uploaderId === userId && role === ProjectRole.member;
    }

    if (att.uploaderId !== userId) {
      return false;
    }

    try {
      await this.assertCanWriteEntity(att.entityType, att.entityId, userId);
      return true;
    } catch (err) {
      if (
        err instanceof ForbiddenException ||
        err instanceof NotFoundException
      ) {
        return false;
      }
      throw err;
    }
  }

  private async resolveProjectForEntity(
    entityType: AttachmentEntityType,
    entityId: string,
  ): Promise<{ projectId: string; ownerId: string } | null> {
    if (entityType === AttachmentEntityType.project) {
      const project = await this.prisma.project.findUnique({
        where: { id: entityId },
        select: { id: true, ownerId: true },
      });
      return project
        ? { projectId: project.id, ownerId: project.ownerId }
        : null;
    }
    if (entityType === AttachmentEntityType.task) {
      const task = await this.prisma.task.findUnique({
        where: { id: entityId },
        select: { projectId: true, project: { select: { ownerId: true } } },
      });
      return task
        ? { projectId: task.projectId, ownerId: task.project.ownerId }
        : null;
    }
    if (entityType === AttachmentEntityType.document) {
      const doc = await this.prisma.document.findUnique({
        where: { id: entityId },
        select: { projectId: true, project: { select: { ownerId: true } } },
      });
      if (!doc || !doc.projectId || !doc.project) {
        return null;
      }
      return { projectId: doc.projectId, ownerId: doc.project.ownerId };
    }
    return null;
  }

  private async canReadProject(
    projectId: string,
    userId: string,
    ownerId?: string,
  ): Promise<boolean> {
    const role = await this.getProjectRole(projectId, userId, ownerId);
    if (role !== null) {
      return true;
    }
    return userCanViewAll(this.prisma, userId);
  }

  private async getProjectRole(
    projectId: string,
    userId: string,
    ownerId?: string,
  ): Promise<ProjectRole | null> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { projectRole: true },
    });
    if (member) {
      return member.projectRole;
    }
    if (ownerId && ownerId === userId) {
      return ProjectRole.owner;
    }
    return null;
  }

  private findApprovalParticipants(entityId: string) {
    return this.prisma.approval.findUnique({
      where: { id: entityId },
      select: {
        id: true,
        applicantId: true,
        approverId: true,
        steps: {
          select: {
            assignees: { select: { userId: true } },
          },
        },
      },
    });
  }

  private isApprovalParticipant(
    approval: {
      applicantId: string;
      approverId: string | null;
      steps: Array<{ assignees: Array<{ userId: string }> }>;
    },
    userId: string,
  ): boolean {
    if (approval.applicantId === userId || approval.approverId === userId) {
      return true;
    }
    return approval.steps.some((step) =>
      step.assignees.some((assignee) => assignee.userId === userId),
    );
  }

  private async isAdmin(userId: string): Promise<boolean> {
    const link = await this.prisma.userRole.findFirst({
      where: {
        userId,
        role: { code: 'admin' },
      },
      select: { userId: true },
    });
    return link !== null;
  }

  private toView(row: AttachmentRow) {
    return {
      id: row.id,
      originalName: row.originalName,
      mimeType: row.mimeType,
      size: row.size,
      entityType: row.entityType,
      entityId: row.entityId,
      uploaderId: row.uploaderId,
      uploader: row.uploader,
      createdAt: row.createdAt,
    };
  }
}
