import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AttachmentEntityType, ProjectRole } from '@prisma/client';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LocalDocsService } from './local-docs.service';

interface DocRecord {
  id: string;
  title: string;
  content: string;
  projectId: string | null;
  authorId: string;
  author: { id: string; username: string };
  project: { id: string; name: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

const DOC_ID = '11111111-1111-4111-8111-111111111111';
const PROJ_ID = '22222222-2222-4222-8222-222222222222';

function makeDoc(overrides: Partial<DocRecord> = {}): DocRecord {
  return {
    id: DOC_ID,
    title: '架构文档',
    content: '# Spec',
    projectId: null,
    authorId: 'u-author',
    author: { id: 'u-author', username: 'author' },
    project: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
  };
}

function makeRoleLinks(roleCode: string, permissionCodes: string[]) {
  return [
    {
      role: {
        code: roleCode,
        permissions: permissionCodes.map((code) => ({
          permission: { code },
        })),
      },
    },
  ];
}

describe('LocalDocsService', () => {
  let service: LocalDocsService;
  let documentFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let documentFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let documentCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let documentUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let documentDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectMemberFindUniqueMock: jest.Mock<
    Promise<{ projectRole: ProjectRole } | null>,
    [unknown]
  >;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let attachmentFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let attachmentDeleteManyMock: jest.Mock<Promise<unknown>, [unknown]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    documentFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    documentFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    documentCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    documentUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    documentDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    projectFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    projectMemberFindUniqueMock = jest.fn<
      Promise<{ projectRole: ProjectRole } | null>,
      [unknown]
    >();
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    attachmentFindManyMock = jest
      .fn<Promise<unknown[]>, [unknown]>()
      .mockResolvedValue([]);
    attachmentDeleteManyMock = jest.fn<Promise<unknown>, [unknown]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        LocalDocsService,
        {
          provide: PrismaService,
          useValue: {
            document: {
              findMany: documentFindManyMock,
              findUnique: documentFindUniqueMock,
              create: documentCreateMock,
              update: documentUpdateMock,
              delete: documentDeleteMock,
            },
            project: {
              findUnique: projectFindUniqueMock,
            },
            projectMember: {
              findUnique: projectMemberFindUniqueMock,
            },
            userRole: {
              findMany: userRoleFindManyMock,
            },
            attachment: {
              findMany: attachmentFindManyMock,
              deleteMany: attachmentDeleteManyMock,
            },
          },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(LocalDocsService);
  });

  describe('list', () => {
    it('returns workspace docs + member project docs when projectId omitted and user lacks project.view_all', async () => {
      userRoleFindManyMock.mockResolvedValue(makeRoleLinks('user', []));
      const rows = [makeDoc()];
      documentFindManyMock.mockResolvedValue(rows);

      await expect(service.list('u-1')).resolves.toEqual(rows);
      expect(documentFindManyMock).toHaveBeenCalledWith({
        where: {
          OR: [
            { projectId: null },
            { project: { members: { some: { userId: 'u-1' } } } },
          ],
        },
        select: expect.any(Object) as unknown,
        orderBy: { updatedAt: 'desc' },
      });
    });

    it('treats empty string projectId as omitted and returns all docs for project.view_all', async () => {
      userRoleFindManyMock.mockResolvedValue(
        makeRoleLinks('lab_admin', ['project.view_all']),
      );
      const rows = [makeDoc(), makeDoc({ id: 'd-2', projectId: PROJ_ID })];
      documentFindManyMock.mockResolvedValue(rows);

      await expect(service.list('u-admin', '')).resolves.toEqual(rows);
      expect(documentFindManyMock).toHaveBeenCalledWith({
        where: undefined,
        select: expect.any(Object) as unknown,
        orderBy: { updatedAt: 'desc' },
      });
    });

    it('rejects invalid projectId UUID with BadRequestException', async () => {
      await expect(service.list('u-1', 'not-a-uuid')).rejects.toThrow(
        BadRequestException,
      );
      expect(projectFindUniqueMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when filtered project does not exist', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(service.list('u-1', PROJ_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(documentFindManyMock).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when filtering a project user cannot access', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: PROJ_ID });
      projectMemberFindUniqueMock.mockResolvedValue(null);
      userRoleFindManyMock.mockResolvedValue(makeRoleLinks('user', []));

      await expect(service.list('u-outsider', PROJ_ID)).rejects.toThrow(
        ForbiddenException,
      );
      expect(documentFindManyMock).not.toHaveBeenCalled();
    });

    it('lists project docs for project viewer without querying userRole', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: PROJ_ID });
      projectMemberFindUniqueMock.mockResolvedValue({ projectRole: 'viewer' });
      const rows = [makeDoc({ projectId: PROJ_ID })];
      documentFindManyMock.mockResolvedValue(rows);

      await expect(service.list('u-viewer', PROJ_ID)).resolves.toEqual(rows);
      expect(userRoleFindManyMock).not.toHaveBeenCalled();
      expect(documentFindManyMock).toHaveBeenCalledWith({
        where: { projectId: PROJ_ID },
        select: expect.any(Object) as unknown,
        orderBy: { updatedAt: 'desc' },
      });
    });

    it('lists project docs for non-member holding project.view_all', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: PROJ_ID });
      projectMemberFindUniqueMock.mockResolvedValue(null);
      userRoleFindManyMock.mockResolvedValue(
        makeRoleLinks('lab_admin', ['project.view_all']),
      );
      const rows = [makeDoc({ projectId: PROJ_ID })];
      documentFindManyMock.mockResolvedValue(rows);

      await expect(service.list('u-labadmin', PROJ_ID)).resolves.toEqual(rows);
    });
  });

  describe('get', () => {
    it('throws NotFoundException when doc does not exist', async () => {
      documentFindUniqueMock.mockResolvedValue(null);

      await expect(service.get(DOC_ID, 'u-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns workspace doc to any authenticated user', async () => {
      const doc = makeDoc({ projectId: null });
      documentFindUniqueMock.mockResolvedValue(doc);

      await expect(service.get(DOC_ID, 'u-other')).resolves.toEqual(doc);
      expect(projectMemberFindUniqueMock).not.toHaveBeenCalled();
    });

    it('returns project doc to project member (viewer)', async () => {
      const doc = makeDoc({
        projectId: PROJ_ID,
        project: { id: PROJ_ID, name: 'P' },
      });
      documentFindUniqueMock.mockResolvedValue(doc);
      projectMemberFindUniqueMock.mockResolvedValue({ projectRole: 'viewer' });

      await expect(service.get(DOC_ID, 'u-viewer')).resolves.toEqual(doc);
    });

    it('returns project doc to non-member with project.view_all', async () => {
      const doc = makeDoc({ projectId: PROJ_ID });
      documentFindUniqueMock.mockResolvedValue(doc);
      projectMemberFindUniqueMock.mockResolvedValue(null);
      userRoleFindManyMock.mockResolvedValue(
        makeRoleLinks('lab_admin', ['project.view_all']),
      );

      await expect(service.get(DOC_ID, 'u-labadmin')).resolves.toEqual(doc);
    });

    it('throws ForbiddenException when non-member without project.view_all reads project doc', async () => {
      const doc = makeDoc({ projectId: PROJ_ID });
      documentFindUniqueMock.mockResolvedValue(doc);
      projectMemberFindUniqueMock.mockResolvedValue(null);
      userRoleFindManyMock.mockResolvedValue(makeRoleLinks('lab_member', []));

      await expect(service.get(DOC_ID, 'u-outsider')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('create', () => {
    it('throws BadRequestException when title is blank after trim', async () => {
      await expect(
        service.create('u-1', { title: '   ', content: 'body' }),
      ).rejects.toThrow(BadRequestException);
      expect(documentCreateMock).not.toHaveBeenCalled();
    });

    it('creates workspace doc, defaults content to "", and writes audit log', async () => {
      const created = makeDoc({ title: '新文档', content: '' });
      documentCreateMock.mockResolvedValue(created);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.create('u-author', { title: '  新文档  ' });

      expect(res).toEqual(created);
      expect(documentCreateMock).toHaveBeenCalledWith({
        data: {
          title: '新文档',
          content: '',
          projectId: null,
          authorId: 'u-author',
        },
        select: expect.any(Object) as unknown,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-author',
        'document.create',
        'document',
        DOC_ID,
        '创建了文档「新文档」',
      );
    });

    it('throws NotFoundException when projectId refers to missing project', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.create('u-1', {
          title: 'Missing Project Doc',
          projectId: PROJ_ID,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(documentCreateMock).not.toHaveBeenCalled();
    });

    it('forbids project viewer and non-member (including project.view_all) from creating project doc', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: PROJ_ID });

      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: 'viewer',
      });
      await expect(
        service.create('u-viewer', { title: 'No Write', projectId: PROJ_ID }),
      ).rejects.toThrow(ForbiddenException);

      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.create('u-labadmin', { title: 'No Write', projectId: PROJ_ID }),
      ).rejects.toThrow(ForbiddenException);

      expect(documentCreateMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('allows project owner and member to create project doc and preserves markdown content', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: PROJ_ID });
      const created = makeDoc({
        projectId: PROJ_ID,
        project: { id: PROJ_ID, name: 'Demo' },
        content: '  # Indented\n\n- item',
      });
      documentCreateMock.mockResolvedValue(created);
      auditWriteMock.mockResolvedValue(undefined);

      for (const role of ['owner', 'member'] as const) {
        projectMemberFindUniqueMock.mockResolvedValueOnce({
          projectRole: role,
        });
        const res = await service.create(`u-${role}`, {
          title: '架构文档',
          content: '  # Indented\n\n- item',
          projectId: PROJ_ID,
        });
        expect(res).toEqual(created);
      }

      expect(auditWriteMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('update', () => {
    it('throws NotFoundException when doc does not exist', async () => {
      documentFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.update(DOC_ID, 'u-1', { title: 'New' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('allows workspace doc author to update and writes audit log', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: null, authorId: 'u-author' }),
      );
      const updated = makeDoc({ title: '已更新', content: '新内容' });
      documentUpdateMock.mockResolvedValue(updated);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.update(DOC_ID, 'u-author', {
        title: '  已更新  ',
        content: '新内容',
      });

      expect(res).toEqual(updated);
      expect(documentUpdateMock).toHaveBeenCalledWith({
        where: { id: DOC_ID },
        data: { title: '已更新', content: '新内容' },
        select: expect.any(Object) as unknown,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-author',
        'document.update',
        'document',
        DOC_ID,
        '更新了文档「已更新」',
      );
    });

    it('allows admin role or user.manage to update another user workspace doc', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: null, authorId: 'u-author' }),
      );
      userRoleFindManyMock.mockResolvedValueOnce(makeRoleLinks('admin', []));
      documentUpdateMock.mockResolvedValue(makeDoc({ content: 'admin fix' }));
      auditWriteMock.mockResolvedValue(undefined);

      await expect(
        service.update(DOC_ID, 'u-admin', { content: 'admin fix' }),
      ).resolves.toMatchObject({ content: 'admin fix' });

      userRoleFindManyMock.mockResolvedValueOnce(
        makeRoleLinks('lab_admin', ['user.manage']),
      );
      await expect(
        service.update(DOC_ID, 'u-labadmin', { content: 'admin fix' }),
      ).resolves.toMatchObject({ content: 'admin fix' });
    });

    it('forbids non-author non-admin from editing workspace doc', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: null, authorId: 'u-author' }),
      );
      userRoleFindManyMock.mockResolvedValue(makeRoleLinks('user', []));

      await expect(
        service.update(DOC_ID, 'u-other', { title: 'Tamper' }),
      ).rejects.toThrow(ForbiddenException);
      expect(documentUpdateMock).not.toHaveBeenCalled();
    });

    it('rejects blank title on update with BadRequestException', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: null, authorId: 'u-author' }),
      );

      await expect(
        service.update(DOC_ID, 'u-author', { title: '   ' }),
      ).rejects.toThrow(BadRequestException);
      expect(documentUpdateMock).not.toHaveBeenCalled();
    });

    it('allows project member (non-author) to edit project doc, and forbids viewer & non-member', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: PROJ_ID, authorId: 'u-owner' }),
      );

      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: 'member',
      });
      const updated = makeDoc({
        projectId: PROJ_ID,
        content: 'Edited by member',
      });
      documentUpdateMock.mockResolvedValue(updated);
      auditWriteMock.mockResolvedValue(undefined);

      await expect(
        service.update(DOC_ID, 'u-member', { content: 'Edited by member' }),
      ).resolves.toEqual(updated);

      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: 'viewer',
      });
      await expect(
        service.update(DOC_ID, 'u-viewer', { content: 'nope' }),
      ).rejects.toThrow(ForbiddenException);

      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        service.update(DOC_ID, 'u-labadmin', { content: 'nope' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('remove', () => {
    it('throws NotFoundException when doc does not exist', async () => {
      documentFindUniqueMock.mockResolvedValue(null);

      await expect(service.remove(DOC_ID, 'u-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('allows workspace doc author or admin to delete and writes audit log, forbids others', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: null, authorId: 'u-author', title: '工作区文档' }),
      );
      documentDeleteMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await expect(service.remove(DOC_ID, 'u-author')).resolves.toEqual({
        ok: true,
      });
      expect(documentDeleteMock).toHaveBeenCalledWith({
        where: { id: DOC_ID },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-author',
        'document.delete',
        'document',
        DOC_ID,
        '删除了文档「工作区文档」',
      );

      userRoleFindManyMock.mockResolvedValueOnce(
        makeRoleLinks('admin', ['user.manage']),
      );
      await expect(service.remove(DOC_ID, 'u-admin')).resolves.toEqual({
        ok: true,
      });

      userRoleFindManyMock.mockResolvedValueOnce(makeRoleLinks('user', []));
      await expect(service.remove(DOC_ID, 'u-other')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('allows project doc author, project owner, or admin to delete; forbids non-author member/viewer/outsider', async () => {
      documentFindUniqueMock.mockResolvedValue(
        makeDoc({
          projectId: PROJ_ID,
          authorId: 'u-author',
          title: '项目文档',
        }),
      );
      documentDeleteMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      // Author can delete
      await expect(service.remove(DOC_ID, 'u-author')).resolves.toEqual({
        ok: true,
      });

      // Project owner (non-author) can delete
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: 'owner',
      });
      await expect(service.remove(DOC_ID, 'u-owner')).resolves.toEqual({
        ok: true,
      });

      // Admin (non-member, non-author) can delete
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      userRoleFindManyMock.mockResolvedValueOnce(
        makeRoleLinks('admin', ['user.manage']),
      );
      await expect(service.remove(DOC_ID, 'u-admin')).resolves.toEqual({
        ok: true,
      });

      // Non-author project member -> 403
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: 'member',
      });
      userRoleFindManyMock.mockResolvedValueOnce(
        makeRoleLinks('lab_member', []),
      );
      await expect(service.remove(DOC_ID, 'u-member')).rejects.toThrow(
        ForbiddenException,
      );

      // Non-author project viewer -> 403
      projectMemberFindUniqueMock.mockResolvedValueOnce({
        projectRole: 'viewer',
      });
      userRoleFindManyMock.mockResolvedValueOnce(makeRoleLinks('user', []));
      await expect(service.remove(DOC_ID, 'u-viewer')).rejects.toThrow(
        ForbiddenException,
      );

      // Non-author outsider -> 403
      projectMemberFindUniqueMock.mockResolvedValueOnce(null);
      userRoleFindManyMock.mockResolvedValueOnce(
        makeRoleLinks('teacher', ['project.view_all']),
      );
      await expect(service.remove(DOC_ID, 'u-teacher')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('unlinks document attachment files (ignoring ENOENT) and deletes their rows', async () => {
      const prevUploadDir = process.env.UPLOAD_DIR;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-doc-att-'));
      process.env.UPLOAD_DIR = tmpDir;
      const stored = '99999999-9999-4999-8999-999999999999.txt';
      fs.writeFileSync(path.join(tmpDir, stored), 'doc-file');

      documentFindUniqueMock.mockResolvedValue(
        makeDoc({ projectId: null, authorId: 'u-author', title: '带附件' }),
      );
      attachmentFindManyMock.mockResolvedValueOnce([
        { id: 'att-1', storedName: stored },
        {
          id: 'att-missing',
          storedName: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.txt',
        },
      ]);
      attachmentDeleteManyMock.mockResolvedValue({ count: 2 });
      documentDeleteMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await expect(service.remove(DOC_ID, 'u-author')).resolves.toEqual({
        ok: true,
      });
      expect(fs.existsSync(path.join(tmpDir, stored))).toBe(false);
      expect(attachmentDeleteManyMock).toHaveBeenCalledWith({
        where: {
          entityType: AttachmentEntityType.document,
          entityId: DOC_ID,
        },
      });
      expect(documentDeleteMock).toHaveBeenCalledWith({
        where: { id: DOC_ID },
      });

      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (prevUploadDir === undefined) {
        delete process.env.UPLOAD_DIR;
      } else {
        process.env.UPLOAD_DIR = prevUploadDir;
      }
    });
  });
});
