import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AnnouncementsService } from './announcements.service';

describe('AnnouncementsService', () => {
  let service: AnnouncementsService;
  let announcementFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let announcementFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let announcementCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let announcementDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let readUpsertMock: jest.Mock<Promise<unknown>, [unknown]>;
  let readCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    announcementFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    announcementFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    announcementCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    announcementDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    readUpsertMock = jest.fn<Promise<unknown>, [unknown]>();
    readCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        AnnouncementsService,
        {
          provide: PrismaService,
          useValue: {
            announcement: {
              findMany: announcementFindManyMock,
              findUnique: announcementFindUniqueMock,
              create: announcementCreateMock,
              delete: announcementDeleteMock,
            },
            announcementRead: {
              upsert: readUpsertMock,
              create: readCreateMock,
            },
            userRole: {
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

    service = moduleRef.get(AnnouncementsService);
  });

  describe('list', () => {
    it('queries announcements with user read status and maps unread flags cleanly', async () => {
      const t1 = new Date('2026-01-02T00:00:00.000Z');
      const t2 = new Date('2026-01-01T00:00:00.000Z');
      announcementFindManyMock.mockResolvedValue([
        {
          id: 'ann-1',
          title: '未读公告',
          content: '内容1',
          authorId: 'u-author',
          createdAt: t1,
          author: { id: 'u-author', username: 'admin' },
          reads: [],
        },
        {
          id: 'ann-2',
          title: '已读公告',
          content: '内容2',
          authorId: 'u-author',
          createdAt: t2,
          author: { id: 'u-author', username: 'admin' },
          reads: [{ userId: 'u-1' }],
        },
      ]);

      const result = await service.list('u-1');

      expect(announcementFindManyMock).toHaveBeenCalledWith({
        orderBy: { createdAt: 'desc' },
        include: {
          author: { select: { id: true, username: true } },
          reads: { where: { userId: 'u-1' }, select: { userId: true } },
        },
      });
      expect(result).toEqual([
        {
          id: 'ann-1',
          title: '未读公告',
          content: '内容1',
          createdAt: t1,
          author: { id: 'u-author', username: 'admin' },
          unread: true,
        },
        {
          id: 'ann-2',
          title: '已读公告',
          content: '内容2',
          createdAt: t2,
          author: { id: 'u-author', username: 'admin' },
          unread: false,
        },
      ]);
      expect(result[0]).not.toHaveProperty('reads');
      expect(result[0]).not.toHaveProperty('authorId');
    });
  });

  describe('get', () => {
    it('throws NotFoundException when announcement does not exist without upserting read record', async () => {
      announcementFindUniqueMock.mockResolvedValue(null);

      await expect(service.get('ann-missing', 'u-1')).rejects.toThrow(
        new NotFoundException('公告不存在'),
      );
      expect(readUpsertMock).not.toHaveBeenCalled();
    });

    it('upserts AnnouncementRead and returns announcement with unread: false', async () => {
      const row = {
        id: 'ann-1',
        title: '公告',
        content: '正文',
        authorId: 'u-author',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        author: { id: 'u-author', username: 'admin' },
      };
      announcementFindUniqueMock.mockResolvedValue(row);
      readUpsertMock.mockResolvedValue({
        announcementId: 'ann-1',
        userId: 'u-1',
      });

      await expect(service.get('ann-1', 'u-1')).resolves.toEqual({
        ...row,
        unread: false,
      });
      expect(announcementFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'ann-1' },
        include: { author: { select: { id: true, username: true } } },
      });
      expect(readUpsertMock).toHaveBeenCalledWith({
        where: {
          announcementId_userId: { announcementId: 'ann-1', userId: 'u-1' },
        },
        update: {},
        create: { announcementId: 'ann-1', userId: 'u-1' },
      });
    });
  });

  describe('create', () => {
    it('defaults omitted content to empty string, marks author read, and writes audit log', async () => {
      const created = {
        id: 'ann-new',
        title: '停机维护',
        content: '',
        authorId: 'u-1',
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        author: { id: 'u-1', username: 'alice' },
      };
      announcementCreateMock.mockResolvedValue(created);
      readCreateMock.mockResolvedValue({
        announcementId: 'ann-new',
        userId: 'u-1',
      });
      auditWriteMock.mockResolvedValue(undefined);

      await expect(
        service.create('u-1', { title: '停机维护' }),
      ).resolves.toEqual({ ...created, unread: false });

      expect(announcementCreateMock).toHaveBeenCalledWith({
        data: { title: '停机维护', content: '', authorId: 'u-1' },
        include: { author: { select: { id: true, username: true } } },
      });
      expect(readCreateMock).toHaveBeenCalledWith({
        data: { announcementId: 'ann-new', userId: 'u-1' },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'announcement.create',
        'announcement',
        'ann-new',
        '发布了公告「停机维护」',
      );
    });

    it('preserves explicit content', async () => {
      const created = {
        id: 'ann-2',
        title: '新版本上线',
        content: '详细说明',
        authorId: 'u-1',
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        author: { id: 'u-1', username: 'alice' },
      };
      announcementCreateMock.mockResolvedValue(created);
      readCreateMock.mockResolvedValue({});
      auditWriteMock.mockResolvedValue(undefined);

      await service.create('u-1', { title: '新版本上线', content: '详细说明' });
      expect(announcementCreateMock).toHaveBeenCalledWith({
        data: { title: '新版本上线', content: '详细说明', authorId: 'u-1' },
        include: { author: { select: { id: true, username: true } } },
      });
    });
  });

  describe('remove', () => {
    it('throws NotFoundException when announcement does not exist', async () => {
      announcementFindUniqueMock.mockResolvedValue(null);

      await expect(service.remove('ann-missing', 'u-1')).rejects.toThrow(
        new NotFoundException('公告不存在'),
      );
      expect(userRoleFindManyMock).not.toHaveBeenCalled();
      expect(announcementDeleteMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('allows author to delete without querying roles and does not write audit log', async () => {
      announcementFindUniqueMock.mockResolvedValue({
        id: 'ann-1',
        authorId: 'u-author',
      });
      announcementDeleteMock.mockResolvedValue({ id: 'ann-1' });

      await expect(service.remove('ann-1', 'u-author')).resolves.toEqual({
        ok: true,
      });
      expect(userRoleFindManyMock).not.toHaveBeenCalled();
      expect(announcementDeleteMock).toHaveBeenCalledWith({
        where: { id: 'ann-1' },
      });
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('allows non-author with user.manage permission to delete without writing audit log', async () => {
      announcementFindUniqueMock.mockResolvedValue({
        id: 'ann-1',
        authorId: 'u-author',
      });
      userRoleFindManyMock.mockResolvedValue([
        {
          role: {
            permissions: [{ permission: { code: 'user.manage' } }],
          },
        },
      ]);
      announcementDeleteMock.mockResolvedValue({ id: 'ann-1' });

      await expect(service.remove('ann-1', 'u-admin')).resolves.toEqual({
        ok: true,
      });
      expect(userRoleFindManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-admin' },
        select: {
          role: {
            select: {
              permissions: {
                select: { permission: { select: { code: true } } },
              },
            },
          },
        },
      });
      expect(announcementDeleteMock).toHaveBeenCalledWith({
        where: { id: 'ann-1' },
      });
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('forbids non-author without user.manage permission (empty roles or other permissions)', async () => {
      announcementFindUniqueMock.mockResolvedValue({
        id: 'ann-1',
        authorId: 'u-author',
      });

      userRoleFindManyMock.mockResolvedValueOnce([]);
      await expect(service.remove('ann-1', 'u-outsider')).rejects.toThrow(
        new ForbiddenException('只有发布人或用户管理员可以删除公告'),
      );

      userRoleFindManyMock.mockResolvedValueOnce([
        {
          role: {
            permissions: [{ permission: { code: 'announcement.publish' } }],
          },
        },
      ]);
      await expect(service.remove('ann-1', 'u-publisher')).rejects.toThrow(
        new ForbiddenException('只有发布人或用户管理员可以删除公告'),
      );

      expect(announcementDeleteMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });
  });
});
