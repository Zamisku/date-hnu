import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ProjectRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CommentsService } from './comments.service';

interface TaskWithProjectMembers {
  id: string;
  title: string;
  projectId: string;
  project: {
    members: {
      userId: string;
      projectRole: ProjectRole;
      user: { username: string };
    }[];
  };
}

function makeTaskContext(
  overrides: Partial<TaskWithProjectMembers> = {},
): TaskWithProjectMembers {
  return {
    id: 't-1',
    title: '实现登录接口',
    projectId: 'p-1',
    project: {
      members: [
        {
          userId: 'u-owner',
          projectRole: 'owner',
          user: { username: 'alice' },
        },
        {
          userId: 'u-member',
          projectRole: 'member',
          user: { username: 'bob_dev' },
        },
        {
          userId: 'u-viewer',
          projectRole: 'viewer',
          user: { username: 'carol_1' },
        },
      ],
    },
    ...overrides,
  };
}

describe('CommentsService', () => {
  let service: CommentsService;
  let taskFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let commentFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let commentCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notifyMock: jest.Mock<Promise<void>, [unknown[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    taskFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    commentFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    commentCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    notifyMock = jest.fn<Promise<void>, [unknown[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        CommentsService,
        {
          provide: PrismaService,
          useValue: {
            task: { findUnique: taskFindUniqueMock },
            userRole: { findMany: userRoleFindManyMock },
            comment: {
              findMany: commentFindManyMock,
              create: commentCreateMock,
            },
          },
        },
        {
          provide: NotificationsService,
          useValue: { notify: notifyMock },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(CommentsService);
  });

  describe('list', () => {
    it('throws NotFoundException when task does not exist', async () => {
      taskFindUniqueMock.mockResolvedValue(null);

      await expect(service.list('missing', 'u-owner')).rejects.toThrow(
        new NotFoundException('任务不存在'),
      );
      expect(commentFindManyMock).not.toHaveBeenCalled();
    });

    it('allows project members (owner/member/viewer) without calling userCanViewAll', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskContext());
      const rows = [
        {
          id: 'c-1',
          content: '第一条评论',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          author: { id: 'u-owner', username: 'alice' },
        },
      ];
      commentFindManyMock.mockResolvedValue(rows);

      await expect(service.list('t-1', 'u-viewer')).resolves.toEqual(rows);
      expect(userRoleFindManyMock).not.toHaveBeenCalled();
      expect(commentFindManyMock).toHaveBeenCalledWith({
        where: { taskId: 't-1' },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          content: true,
          createdAt: true,
          author: { select: { id: true, username: true } },
        },
      });
    });

    it('allows non-member with project.view_all and rejects non-member without it', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskContext());
      userRoleFindManyMock.mockResolvedValueOnce([
        {
          role: {
            permissions: [{ permission: { code: 'project.view_all' } }],
          },
        },
      ]);
      commentFindManyMock.mockResolvedValue([]);

      await expect(service.list('t-1', 'u-admin')).resolves.toEqual([]);

      userRoleFindManyMock.mockResolvedValueOnce([]);
      await expect(service.list('t-1', 'u-outsider')).rejects.toThrow(
        new ForbiddenException('无权查看该任务'),
      );
    });
  });

  describe('create', () => {
    it('throws NotFoundException when task is missing and ForbiddenException when non-member lacks view_all', async () => {
      taskFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.create('missing', 'u-owner', 'hi')).rejects.toThrow(
        new NotFoundException('任务不存在'),
      );

      taskFindUniqueMock.mockResolvedValueOnce(makeTaskContext());
      userRoleFindManyMock.mockResolvedValueOnce([]);
      await expect(service.create('t-1', 'u-outsider', 'hi')).rejects.toThrow(
        new ForbiddenException('无权查看该任务'),
      );
    });

    it('forbids viewer and non-member view_all user from commenting', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskContext());

      await expect(service.create('t-1', 'u-viewer', 'hi')).rejects.toThrow(
        new ForbiddenException('只有项目负责人或成员可以评论'),
      );

      userRoleFindManyMock.mockResolvedValueOnce([
        {
          role: {
            permissions: [{ permission: { code: 'project.view_all' } }],
          },
        },
      ]);
      await expect(service.create('t-1', 'u-admin', 'hi')).rejects.toThrow(
        new ForbiddenException('只有项目负责人或成员可以评论'),
      );
      expect(commentCreateMock).not.toHaveBeenCalled();
    });

    it('rejects whitespace-only content with BadRequestException', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskContext());

      await expect(
        service.create('t-1', 'u-member', '   \n\t  '),
      ).rejects.toThrow(new BadRequestException('评论不能为空'));
      expect(commentCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('trims content, deduplicates @mentions, excludes self and non-members, notifies, and writes audit', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskContext());
      const created = {
        id: 'c-10',
        content:
          '请 @bob_dev @bob_dev 和 @carol_1 看下，忽略 @alice @outsider @ab @a-b',
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        author: { id: 'u-owner', username: 'alice' },
      };
      commentCreateMock.mockResolvedValue(created);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.create(
        't-1',
        'u-owner',
        '  请 @bob_dev @bob_dev 和 @carol_1 看下，忽略 @alice @outsider @ab @a-b  ',
      );

      expect(commentCreateMock).toHaveBeenCalledWith({
        data: {
          taskId: 't-1',
          authorId: 'u-owner',
          content:
            '请 @bob_dev @bob_dev 和 @carol_1 看下，忽略 @alice @outsider @ab @a-b',
        },
        select: {
          id: true,
          content: true,
          createdAt: true,
          author: { select: { id: true, username: true } },
        },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-member',
          type: 'comment.mention',
          title: 'alice 在任务「实现登录接口」中提到了你',
          link: '/projects/p-1?task=t-1',
          targetKey: 'c-10',
        },
        {
          userId: 'u-viewer',
          type: 'comment.mention',
          title: 'alice 在任务「实现登录接口」中提到了你',
          link: '/projects/p-1?task=t-1',
          targetKey: 'c-10',
        },
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-owner',
        'comment.create',
        'comment',
        'c-10',
        '在任务「实现登录接口」下发表了评论',
      );
      expect(res).toEqual(created);
    });

    it('notifies mentioned members when the username is Chinese', async () => {
      taskFindUniqueMock.mockResolvedValue(
        makeTaskContext({
          project: {
            members: [
              {
                userId: 'u-owner',
                projectRole: 'owner',
                user: { username: 'alice' },
              },
              {
                userId: 'u-cjk',
                projectRole: 'member',
                user: { username: '林毅晨' },
              },
            ],
          },
        }),
      );
      const created = {
        id: 'c-12',
        content: '请 @林毅晨 看下',
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        author: { id: 'u-owner', username: 'alice' },
      };
      commentCreateMock.mockResolvedValue(created);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await service.create('t-1', 'u-owner', '请 @林毅晨 看下');

      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-cjk',
          type: 'comment.mention',
          title: 'alice 在任务「实现登录接口」中提到了你',
          link: '/projects/p-1?task=t-1',
          targetKey: 'c-12',
        },
      ]);
    });

    it('calls notifications.notify([]) when there are no valid @mentions', async () => {
      taskFindUniqueMock.mockResolvedValue(makeTaskContext());
      const created = {
        id: 'c-11',
        content: '纯文本评论',
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        author: { id: 'u-member', username: 'bob_dev' },
      };
      commentCreateMock.mockResolvedValue(created);
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      await service.create('t-1', 'u-member', '纯文本评论');

      expect(notifyMock).toHaveBeenCalledWith([]);
      expect(auditWriteMock).toHaveBeenCalledTimes(1);
    });
  });
});
