import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AttachmentEntityType, ProjectRole } from '@prisma/client';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  AttachmentsService,
  MAX_ATTACHMENT_SIZE,
  type UploadedAttachmentFile,
} from './attachments.service';
import {
  buildContentDisposition,
  buildStoredName,
  resolveSafeFilePath,
  sanitizeMimeType,
  sanitizeOriginalName,
} from './filename.util';

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array),
    );
  }
  return Buffer.concat(chunks);
}

function makeFile(
  overrides: Partial<UploadedAttachmentFile> = {},
): UploadedAttachmentFile {
  const buffer = overrides.buffer ?? Buffer.from('hello-attachment', 'utf8');
  return {
    originalname: overrides.originalname ?? 'notes.txt',
    mimetype: overrides.mimetype ?? 'text/plain',
    size: overrides.size ?? buffer.length,
    buffer,
  };
}

function makeAttachmentRow(
  overrides: Partial<{
    id: string;
    originalName: string;
    storedName: string;
    mimeType: string;
    size: number;
    entityType: AttachmentEntityType;
    entityId: string;
    uploaderId: string;
    createdAt: Date;
  }> = {},
) {
  const uploaderId = overrides.uploaderId ?? 'u-uploader';
  return {
    id: overrides.id ?? '11111111-1111-4111-8111-111111111111',
    originalName: overrides.originalName ?? 'notes.txt',
    storedName:
      overrides.storedName ?? '22222222-2222-4222-8222-222222222222.txt',
    mimeType: overrides.mimeType ?? 'text/plain',
    size: overrides.size ?? 16,
    entityType: overrides.entityType ?? AttachmentEntityType.project,
    entityId: overrides.entityId ?? '33333333-3333-4333-8333-333333333333',
    uploaderId,
    uploader: { id: uploaderId, username: 'alice' },
    createdAt: overrides.createdAt ?? new Date('2026-06-15T10:00:00.000Z'),
  };
}

describe('filename.util', () => {
  it('sanitizes path traversal, backslashes, double dots, control chars, and empty inputs', () => {
    expect(sanitizeOriginalName('lab-artifact.bin')).toBe('lab-artifact.bin');
    expect(sanitizeOriginalName('实验报告 2026.pdf')).toBe('实验报告 2026.pdf');
    expect(sanitizeOriginalName('../../evil.txt')).toBe('evil.txt');
    expect(sanitizeOriginalName('..\\..\\windows\\evil.txt')).toBe('evil.txt');
    expect(sanitizeOriginalName('foo..bar...txt')).toBe('foo.bar.txt');
    expect(sanitizeOriginalName('../../..')).toBe('file');
    expect(sanitizeOriginalName('...///\\\\')).toBe('file');
    expect(sanitizeOriginalName('   ')).toBe('file');
    expect(sanitizeOriginalName(undefined)).toBe('file');
    expect(sanitizeOriginalName('a\r\nX-Inject: 1\x00.txt')).toBe(
      'aX-Inject: 1.txt',
    );

    const longName = `${'a'.repeat(250)}.pdf`;
    const sanitizedLong = sanitizeOriginalName(longName);
    expect(sanitizedLong.length).toBeLessThanOrEqual(200);
    expect(sanitizedLong.endsWith('.pdf')).toBe(true);
  });

  it('builds safe UUID stored names and enforces storage root containment', () => {
    const withExt = buildStoredName('Report.PDF');
    expect(withExt).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/,
    );

    const withoutSafeExt = buildStoredName('archive.tar.verylongextension');
    expect(withoutSafeExt).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    const root = '/tmp/pm-uploads-root';
    expect(resolveSafeFilePath(root, 'abc.txt')).toBe(
      path.resolve(root, 'abc.txt'),
    );
    expect(() => resolveSafeFilePath(root, '../escape.txt')).toThrow(
      BadRequestException,
    );
    expect(() => resolveSafeFilePath(root, 'sub/file.txt')).toThrow(
      BadRequestException,
    );
    expect(() => resolveSafeFilePath(root, 'sub\\file.txt')).toThrow(
      BadRequestException,
    );
    expect(() => resolveSafeFilePath(root, 'bad\0name')).toThrow(
      BadRequestException,
    );
    expect(() => resolveSafeFilePath(root, '')).toThrow(BadRequestException);
  });

  it('builds safe RFC 5987 Content-Disposition and sanitizes MIME types', () => {
    const ascii = buildContentDisposition('lab-artifact.bin');
    expect(ascii).toBe(
      'attachment; filename="lab-artifact.bin"; filename*=UTF-8\'\'lab-artifact.bin',
    );

    const trav = buildContentDisposition('../../evil.txt');
    expect(trav).not.toContain('..');
    expect(trav).not.toContain('/');
    expect(trav).not.toContain('\\');
    expect(trav).toContain('filename="evil.txt"');

    const utf8 = buildContentDisposition('实验报告.pdf');
    expect(utf8).toContain('filename="file.pdf"');
    expect(utf8).toContain(
      `filename*=UTF-8''${encodeURIComponent('实验报告.pdf')}`,
    );
    expect(utf8).not.toContain('..');
    expect(utf8).not.toContain('/');
    expect(utf8).not.toContain('\\');

    expect(sanitizeMimeType('application/pdf')).toBe('application/pdf');
    expect(sanitizeMimeType('text/plain; charset=utf-8')).toBe('text/plain');
    expect(sanitizeMimeType('text/plain\r\nX-Bad: 1')).toBe(
      'application/octet-stream',
    );
    expect(sanitizeMimeType('invalid-mime')).toBe('application/octet-stream');
    expect(sanitizeMimeType(undefined)).toBe('application/octet-stream');
  });
});

describe('AttachmentsService', () => {
  let service: AttachmentsService;
  let tmpUploadDir: string;
  let prevUploadDir: string | undefined;

  let attachmentCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let attachmentFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let attachmentFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let attachmentDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectMemberFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let taskFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let documentFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let reportFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let approvalFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userRoleFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    prevUploadDir = process.env.UPLOAD_DIR;
    tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-att-spec-'));
    process.env.UPLOAD_DIR = tmpUploadDir;

    attachmentCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    attachmentFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    attachmentFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    attachmentDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    projectFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    projectMemberFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    taskFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    documentFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    reportFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    approvalFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    userRoleFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        AttachmentsService,
        {
          provide: PrismaService,
          useValue: {
            attachment: {
              create: attachmentCreateMock,
              findMany: attachmentFindManyMock,
              findUnique: attachmentFindUniqueMock,
              delete: attachmentDeleteMock,
            },
            project: { findUnique: projectFindUniqueMock },
            projectMember: { findUnique: projectMemberFindUniqueMock },
            task: { findUnique: taskFindUniqueMock },
            document: { findUnique: documentFindUniqueMock },
            report: { findUnique: reportFindUniqueMock },
            approval: { findUnique: approvalFindUniqueMock },
            userRole: {
              findFirst: userRoleFindFirstMock,
              findMany: userRoleFindManyMock,
            },
          },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(AttachmentsService);
  });

  afterEach(() => {
    if (prevUploadDir === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = prevUploadDir;
    }
    fs.rmSync(tmpUploadDir, { recursive: true, force: true });
  });

  describe('upload', () => {
    it('rejects missing file, non-buffer file, and oversized file before querying Prisma', async () => {
      await expect(
        service.upload('u-1', AttachmentEntityType.project, 'p-1', undefined),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.upload('u-1', AttachmentEntityType.project, 'p-1', {
          originalname: 'a.txt',
          mimetype: 'text/plain',
          size: 10,
          buffer: null as unknown as Buffer,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.upload(
          'u-1',
          AttachmentEntityType.project,
          'p-1',
          makeFile({ size: MAX_ATTACHMENT_SIZE + 1 }),
        ),
      ).rejects.toThrow(PayloadTooLargeException);

      expect(projectFindUniqueMock).not.toHaveBeenCalled();
      expect(attachmentCreateMock).not.toHaveBeenCalled();
    });

    it('writes binary+UTF8 bytes to disk, sanitizes traversal filename, persists metadata, logs audit, and hides storedName', async () => {
      const binaryPart = Buffer.from([
        0x00, 0x01, 0x89, 0x50, 0x4e, 0x47, 0xff,
      ]);
      const utf8Part = Buffer.from('实验室测试附件内容-UTF8-end', 'utf8');
      const payload = Buffer.concat([binaryPart, utf8Part]);

      taskFindUniqueMock.mockResolvedValue({
        id: 't-1',
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValue({
        projectRole: ProjectRole.member,
      });

      let capturedStoredName = '';
      attachmentCreateMock.mockImplementation((args: unknown) => {
        const data = (args as { data: Record<string, unknown> }).data;
        capturedStoredName = data.storedName as string;
        return Promise.resolve(
          makeAttachmentRow({
            id: 'att-1',
            originalName: data.originalName as string,
            storedName: capturedStoredName,
            mimeType: data.mimeType as string,
            size: data.size as number,
            entityType: AttachmentEntityType.task,
            entityId: 't-1',
            uploaderId: 'u-member',
          }),
        );
      });
      auditWriteMock.mockResolvedValue(undefined);

      const view = await service.upload(
        'u-member',
        AttachmentEntityType.task,
        't-1',
        makeFile({
          originalname: '../../evil.bin',
          mimetype: 'application/octet-stream',
          buffer: payload,
        }),
      );

      expect(view.originalName).toBe('evil.bin');
      expect(view.size).toBe(payload.length);
      expect(view.entityType).toBe('task');
      expect(view.entityId).toBe('t-1');
      expect(view.uploaderId).toBe('u-member');
      expect(view).not.toHaveProperty('storedName');

      const diskPath = path.join(tmpUploadDir, capturedStoredName);
      expect(fs.existsSync(diskPath)).toBe(true);
      expect(fs.readFileSync(diskPath).equals(payload)).toBe(true);

      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-member',
        'attachment.upload',
        'attachment',
        'att-1',
        expect.stringContaining('evil.bin'),
      );
    });

    it('cleans up disk file when Prisma create fails', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: 'p-1', ownerId: 'u-1' });
      projectMemberFindUniqueMock.mockResolvedValue({
        projectRole: ProjectRole.owner,
      });
      attachmentCreateMock.mockRejectedValue(new Error('DB write failed'));

      await expect(
        service.upload('u-1', AttachmentEntityType.project, 'p-1', makeFile()),
      ).rejects.toThrow('DB write failed');

      expect(fs.readdirSync(tmpUploadDir)).toEqual([]);
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('enforces write RBAC matrix across project, task, document, report, and approval', async () => {
      // 1. project: missing -> 404, viewer -> 403, non-member -> 403
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.upload(
          'u-1',
          AttachmentEntityType.project,
          'p-404',
          makeFile(),
        ),
      ).rejects.toThrow(NotFoundException);

      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.viewer,
      });
      await expect(
        service.upload(
          'u-viewer',
          AttachmentEntityType.project,
          'p-1',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.upload(
          'u-outsider',
          AttachmentEntityType.project,
          'p-1',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 2. task: missing -> 404, viewer -> 403
      taskFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.upload('u-1', AttachmentEntityType.task, 't-404', makeFile()),
      ).rejects.toThrow(NotFoundException);

      taskFindUniqueMock.mockResolvedValueOnce({
        id: 't-1',
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.viewer,
      });
      await expect(
        service.upload(
          'u-viewer',
          AttachmentEntityType.task,
          't-1',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 3. document: missing -> 404; project doc viewer -> 403; workspace doc outsider -> 403, admin -> 201, author -> 201
      documentFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.upload(
          'u-1',
          AttachmentEntityType.document,
          'd-404',
          makeFile(),
        ),
      ).rejects.toThrow(NotFoundException);

      documentFindUniqueMock.mockResolvedValueOnce({
        id: 'd-proj',
        projectId: 'p-1',
        authorId: 'u-owner',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.viewer,
      });
      await expect(
        service.upload(
          'u-viewer',
          AttachmentEntityType.document,
          'd-proj',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      documentFindUniqueMock.mockResolvedValueOnce({
        id: 'd-ws',
        projectId: null,
        authorId: 'u-author',
        project: null,
      });
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      await expect(
        service.upload(
          'u-lab-admin',
          AttachmentEntityType.document,
          'd-ws',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      documentFindUniqueMock.mockResolvedValueOnce({
        id: 'd-ws',
        projectId: null,
        authorId: 'u-author',
        project: null,
      });
      userRoleFindFirstMock.mockResolvedValueOnce({ userId: 'u-admin' });
      attachmentCreateMock.mockResolvedValueOnce(
        makeAttachmentRow({
          entityType: AttachmentEntityType.document,
          entityId: 'd-ws',
          uploaderId: 'u-admin',
        }),
      );
      auditWriteMock.mockResolvedValueOnce(undefined);
      await expect(
        service.upload(
          'u-admin',
          AttachmentEntityType.document,
          'd-ws',
          makeFile(),
        ),
      ).resolves.toMatchObject({ entityType: 'document', entityId: 'd-ws' });

      // 4. report: missing -> 404; outsider -> 403; recipient -> 201
      reportFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.upload('u-1', AttachmentEntityType.report, 'r-404', makeFile()),
      ).rejects.toThrow(NotFoundException);

      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });
      await expect(
        service.upload(
          'u-lab-admin',
          AttachmentEntityType.report,
          'r-1',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });
      attachmentCreateMock.mockResolvedValueOnce(
        makeAttachmentRow({
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
          uploaderId: 'u-teacher',
        }),
      );
      auditWriteMock.mockResolvedValueOnce(undefined);
      await expect(
        service.upload(
          'u-teacher',
          AttachmentEntityType.report,
          'r-1',
          makeFile(),
        ),
      ).resolves.toMatchObject({ entityType: 'report', entityId: 'r-1' });

      // 5. approval: missing -> 404; outsider -> 403; step assignee -> 201
      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.upload(
          'u-1',
          AttachmentEntityType.approval,
          'a-404',
          makeFile(),
        ),
      ).rejects.toThrow(NotFoundException);

      approvalFindUniqueMock.mockResolvedValueOnce({
        id: 'a-1',
        applicantId: 'u-applicant',
        approverId: null,
        steps: [{ assignees: [{ userId: 'u-step-approver' }] }],
      });
      await expect(
        service.upload(
          'u-lab-admin',
          AttachmentEntityType.approval,
          'a-1',
          makeFile(),
        ),
      ).rejects.toThrow(ForbiddenException);

      approvalFindUniqueMock.mockResolvedValueOnce({
        id: 'a-1',
        applicantId: 'u-applicant',
        approverId: null,
        steps: [{ assignees: [{ userId: 'u-step-approver' }] }],
      });
      attachmentCreateMock.mockResolvedValueOnce(
        makeAttachmentRow({
          entityType: AttachmentEntityType.approval,
          entityId: 'a-1',
          uploaderId: 'u-step-approver',
        }),
      );
      auditWriteMock.mockResolvedValueOnce(undefined);
      await expect(
        service.upload(
          'u-step-approver',
          AttachmentEntityType.approval,
          'a-1',
          makeFile(),
        ),
      ).resolves.toMatchObject({ entityType: 'approval', entityId: 'a-1' });
    });
  });

  describe('list', () => {
    it('allows project viewer, project.view_all holder, workspace doc reader, report/approval participants and blocks outsiders', async () => {
      // project viewer -> allowed
      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.viewer,
      });
      attachmentFindManyMock.mockResolvedValueOnce([makeAttachmentRow()]);
      const listRes = await service.list(
        'u-viewer',
        AttachmentEntityType.project,
        'p-1',
      );
      expect(listRes).toHaveLength(1);
      expect(listRes[0]).not.toHaveProperty('storedName');

      // task non-member with project.view_all -> allowed
      taskFindUniqueMock.mockResolvedValueOnce({
        id: 't-1',
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      userRoleFindManyMock.mockResolvedValueOnce([
        {
          role: { permissions: [{ permission: { code: 'project.view_all' } }] },
        },
      ]);
      attachmentFindManyMock.mockResolvedValueOnce([]);
      await expect(
        service.list('u-teacher', AttachmentEntityType.task, 't-1'),
      ).resolves.toEqual([]);

      // project doc outsider without project.view_all -> 403
      documentFindUniqueMock.mockResolvedValueOnce({
        id: 'd-proj',
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      userRoleFindManyMock.mockResolvedValueOnce([]);
      await expect(
        service.list('u-outsider', AttachmentEntityType.document, 'd-proj'),
      ).rejects.toThrow(ForbiddenException);

      // workspace doc -> any authenticated user allowed
      documentFindUniqueMock.mockResolvedValueOnce({
        id: 'd-ws',
        projectId: null,
        project: null,
      });
      attachmentFindManyMock.mockResolvedValueOnce([]);
      await expect(
        service.list('u-anyone', AttachmentEntityType.document, 'd-ws'),
      ).resolves.toEqual([]);

      // report: labAdmin (not author/recipient) -> 403
      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });
      await expect(
        service.list('u-lab-admin', AttachmentEntityType.report, 'r-1'),
      ).rejects.toThrow(ForbiddenException);

      // approval: labAdmin (not applicant/approver/assignee) -> 403; assignee -> 200
      approvalFindUniqueMock.mockResolvedValueOnce({
        id: 'a-1',
        applicantId: 'u-applicant',
        approverId: 'u-teacher',
        steps: [{ assignees: [{ userId: 'u-teacher' }] }],
      });
      await expect(
        service.list('u-lab-admin', AttachmentEntityType.approval, 'a-1'),
      ).rejects.toThrow(ForbiddenException);

      approvalFindUniqueMock.mockResolvedValueOnce({
        id: 'a-1',
        applicantId: 'u-applicant',
        approverId: null,
        steps: [{ assignees: [{ userId: 'u-assignee-2' }] }],
      });
      attachmentFindManyMock.mockResolvedValueOnce([]);
      await expect(
        service.list('u-assignee-2', AttachmentEntityType.approval, 'a-1'),
      ).resolves.toEqual([]);
    });

    it('returns 404 when target entity does not exist across all 5 entity types', async () => {
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.list('u-1', AttachmentEntityType.project, 'p-404'),
      ).rejects.toThrow(NotFoundException);

      taskFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.list('u-1', AttachmentEntityType.task, 't-404'),
      ).rejects.toThrow(NotFoundException);

      documentFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.list('u-1', AttachmentEntityType.document, 'd-404'),
      ).rejects.toThrow(NotFoundException);

      reportFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.list('u-1', AttachmentEntityType.report, 'r-404'),
      ).rejects.toThrow(NotFoundException);

      approvalFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.list('u-1', AttachmentEntityType.approval, 'a-404'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('prepareDownload', () => {
    it('streams byte-exact file with safe Content-Disposition and enforces 404/403/traversal checks', async () => {
      // Missing attachment -> 404
      attachmentFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.prepareDownload('att-404', 'u-1')).rejects.toThrow(
        NotFoundException,
      );

      // Unauthorized user -> 403
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
        }),
      );
      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });
      await expect(
        service.prepareDownload('att-1', 'u-lab-admin'),
      ).rejects.toThrow(ForbiddenException);

      // Tampered storedName -> 400 (cannot escape UPLOAD_DIR)
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          storedName: '../../etc/passwd',
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
        }),
      );
      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });
      await expect(
        service.prepareDownload('att-tampered', 'u-author'),
      ).rejects.toThrow(BadRequestException);

      // Missing disk file -> 404
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          storedName: 'missing-on-disk.bin',
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
        }),
      );
      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });
      await expect(
        service.prepareDownload('att-gone', 'u-author'),
      ).rejects.toThrow(NotFoundException);

      // Happy path: byte-exact stream + safe headers
      const storedName = '55555555-5555-4555-8555-555555555555.bin';
      const bytes = Buffer.from([
        0x00, 0x01, 0x89, 0x50, 0x4e, 0x47, 0xff, 0x42,
      ]);
      fs.writeFileSync(path.join(tmpUploadDir, storedName), bytes);

      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-ok',
          originalName: '../../危险测试.bin',
          storedName,
          mimeType: 'application/octet-stream',
          size: bytes.length,
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
        }),
      );
      reportFindUniqueMock.mockResolvedValueOnce({
        id: 'r-1',
        authorId: 'u-author',
        recipientId: 'u-teacher',
      });

      const dl = await service.prepareDownload('att-ok', 'u-teacher');
      expect(dl.mimeType).toBe('application/octet-stream');
      expect(dl.size).toBe(bytes.length);
      expect(dl.contentDisposition).not.toContain('..');
      expect(dl.contentDisposition).not.toContain('/');
      expect(dl.contentDisposition).not.toContain('\\');

      const downloaded = await streamToBuffer(dl.stream);
      expect(downloaded.equals(bytes)).toBe(true);
    });
  });

  describe('remove', () => {
    it('returns 404 when attachment does not exist', async () => {
      attachmentFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.remove('att-404', 'u-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('allows uploader, project owner (for project/task/project-doc), and system admin, while rejecting non-owned lab_admin/member/viewer', async () => {
      // 1. Uploader deletes own attachment + removes file on disk + writes audit
      const stored1 = '66666666-6666-4666-8666-666666666666.txt';
      const disk1 = path.join(tmpUploadDir, stored1);
      fs.writeFileSync(disk1, 'bye');

      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-u',
          storedName: stored1,
          uploaderId: 'u-uploader',
          entityType: AttachmentEntityType.project,
          entityId: 'p-1',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.member,
      });
      attachmentDeleteMock.mockResolvedValueOnce({});
      auditWriteMock.mockResolvedValueOnce(undefined);

      await expect(service.remove('att-u', 'u-uploader')).resolves.toEqual({
        ok: true,
      });
      expect(fs.existsSync(disk1)).toBe(false);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-uploader',
        'attachment.delete',
        'attachment',
        'att-u',
        expect.any(String),
      );

      // 2. System admin deletes report attachment uploaded by someone else (ignores ENOENT if disk file missing)
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-adm',
          storedName: 'already-missing.txt',
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
          uploaderId: 'u-member',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce({ userId: 'u-admin' });
      attachmentDeleteMock.mockResolvedValueOnce({});
      auditWriteMock.mockResolvedValueOnce(undefined);

      await expect(service.remove('att-adm', 'u-admin')).resolves.toEqual({
        ok: true,
      });
      expect(userRoleFindFirstMock).toHaveBeenCalledWith({
        where: { userId: 'u-admin', role: { code: 'admin' } },
        select: { userId: true },
      });

      // 3. Project owner deletes member's task attachment -> allowed
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-task',
          storedName: 'missing-2.txt',
          entityType: AttachmentEntityType.task,
          entityId: 't-1',
          uploaderId: 'u-member',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      taskFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.owner,
      });
      attachmentDeleteMock.mockResolvedValueOnce({});
      auditWriteMock.mockResolvedValueOnce(undefined);

      await expect(service.remove('att-task', 'u-owner')).resolves.toEqual({
        ok: true,
      });

      // 4. Project owner deletes member's project-doc attachment -> allowed
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-pdoc',
          storedName: 'missing-3.txt',
          entityType: AttachmentEntityType.document,
          entityId: 'd-proj',
          uploaderId: 'u-member',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      documentFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.owner,
      });
      attachmentDeleteMock.mockResolvedValueOnce({});
      auditWriteMock.mockResolvedValueOnce(undefined);

      await expect(service.remove('att-pdoc', 'u-owner')).resolves.toEqual({
        ok: true,
      });

      // 5. Project member (not uploader) deleting owner's attachment -> 403
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-owner',
          entityType: AttachmentEntityType.project,
          entityId: 'p-1',
          uploaderId: 'u-owner',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.member,
      });
      await expect(service.remove('att-owner', 'u-member')).rejects.toThrow(
        ForbiddenException,
      );

      // 6. Project viewer (not uploader) -> 403
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-owner',
          entityType: AttachmentEntityType.project,
          entityId: 'p-1',
          uploaderId: 'u-owner',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.viewer,
      });
      await expect(service.remove('att-owner', 'u-viewer')).rejects.toThrow(
        ForbiddenException,
      );

      // 7. lab_admin (not admin role, not uploader) deleting report/approval/workspace-doc -> 403
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-rep',
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
          uploaderId: 'u-member',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      await expect(service.remove('att-rep', 'u-lab-admin')).rejects.toThrow(
        ForbiddenException,
      );

      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-wdoc',
          entityType: AttachmentEntityType.document,
          entityId: 'd-ws',
          uploaderId: 'u-member',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      documentFindUniqueMock.mockResolvedValueOnce({
        projectId: null,
        project: null,
      });
      await expect(service.remove('att-wdoc', 'u-lab-admin')).rejects.toThrow(
        ForbiddenException,
      );

      // 8. Project owner deletes member's project attachment -> allowed
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-proj-member',
          storedName: 'missing-4.txt',
          entityType: AttachmentEntityType.project,
          entityId: 'p-1',
          uploaderId: 'u-member',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.owner,
      });
      attachmentDeleteMock.mockResolvedValueOnce({});
      auditWriteMock.mockResolvedValueOnce(undefined);
      await expect(
        service.remove('att-proj-member', 'u-owner'),
      ).resolves.toEqual({ ok: true });

      // 9. Non-uploader approval participant -> 403
      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-appr',
          entityType: AttachmentEntityType.approval,
          entityId: 'a-1',
          uploaderId: 'u-applicant',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      await expect(service.remove('att-appr', 'u-teacher')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects an uploader who no longer has write access to the parent project, task, or project doc', async () => {
      const stored = '77777777-7777-4777-8777-777777777777.txt';
      const disk = path.join(tmpUploadDir, stored);
      fs.writeFileSync(disk, 'stay');

      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-removed',
          storedName: stored,
          entityType: AttachmentEntityType.project,
          entityId: 'p-1',
          uploaderId: 'u-removed',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      projectFindUniqueMock.mockResolvedValueOnce({
        id: 'p-1',
        ownerId: 'u-owner',
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.remove('att-removed', 'u-removed')).rejects.toThrow(
        ForbiddenException,
      );

      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-task-removed',
          storedName: stored,
          entityType: AttachmentEntityType.task,
          entityId: 't-1',
          uploaderId: 'u-removed',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      taskFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: ProjectRole.viewer,
      });
      await expect(
        service.remove('att-task-removed', 'u-removed'),
      ).rejects.toThrow(ForbiddenException);

      attachmentFindUniqueMock.mockResolvedValueOnce(
        makeAttachmentRow({
          id: 'att-doc-removed',
          storedName: stored,
          entityType: AttachmentEntityType.document,
          entityId: 'd-1',
          uploaderId: 'u-removed',
        }),
      );
      userRoleFindFirstMock.mockResolvedValueOnce(null);
      documentFindUniqueMock.mockResolvedValueOnce({
        projectId: 'p-1',
        project: { ownerId: 'u-owner' },
      });
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.remove('att-doc-removed', 'u-removed'),
      ).rejects.toThrow(ForbiddenException);

      expect(fs.existsSync(disk)).toBe(true);
      expect(attachmentDeleteMock).not.toHaveBeenCalled();
    });

    it('unlinks the disk file before deleting the row and keeps the row when unlink fails', async () => {
      const stored = '88888888-8888-4888-8888-888888888888.txt';
      const disk = path.join(tmpUploadDir, stored);
      fs.writeFileSync(disk, 'busy');

      attachmentFindUniqueMock.mockResolvedValue(
        makeAttachmentRow({
          id: 'att-busy',
          storedName: stored,
          entityType: AttachmentEntityType.report,
          entityId: 'r-1',
          uploaderId: 'u-admin',
        }),
      );
      userRoleFindFirstMock.mockResolvedValue({ userId: 'u-admin' });

      const order: string[] = [];
      const unlinkSpy = jest
        .spyOn(fs.promises, 'unlink')
        .mockImplementation(() => {
          order.push('unlink');
          return Promise.resolve();
        });
      attachmentDeleteMock.mockImplementation(() => {
        order.push('delete');
        return Promise.resolve({});
      });
      auditWriteMock.mockResolvedValue(undefined);

      await expect(service.remove('att-busy', 'u-admin')).resolves.toEqual({
        ok: true,
      });
      expect(order).toEqual(['unlink', 'delete']);

      unlinkSpy.mockRejectedValueOnce(
        Object.assign(new Error('busy'), { code: 'EBUSY' }),
      );
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      await expect(service.remove('att-busy', 'u-admin')).rejects.toThrow(
        'busy',
      );
      expect(warnSpy).toHaveBeenCalled();
      expect(attachmentDeleteMock).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(disk)).toBe(true);

      unlinkSpy.mockRestore();
      warnSpy.mockRestore();
    });
  });
});
