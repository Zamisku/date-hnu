import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  NotificationsService,
  type NotifyInput,
} from '../notifications/notifications.service';
import { ReportsService } from './reports.service';

const reportInclude = {
  author: { select: { id: true, username: true } },
  recipient: { select: { id: true, username: true } },
};

const recipientWhere = {
  status: 'active',
  roles: {
    some: {
      role: {
        permissions: { some: { permission: { code: 'approval.review' } } },
      },
    },
  },
};

function makeReportRow(
  overrides: Partial<{
    id: string;
    title: string;
    content: string;
    periodStart: Date | null;
    periodEnd: Date | null;
    readAt: Date | null;
    createdAt: Date;
    authorId: string;
    recipientId: string;
  }> = {},
) {
  const authorId = overrides.authorId ?? 'u-author';
  const recipientId = overrides.recipientId ?? 'u-recipient';
  return {
    id: overrides.id ?? 'rp-1',
    title: overrides.title ?? '第1周周报',
    content: overrides.content ?? '完成了基线测试',
    periodStart:
      overrides.periodStart !== undefined
        ? overrides.periodStart
        : new Date('2026-06-08T00:00:00.000Z'),
    periodEnd:
      overrides.periodEnd !== undefined
        ? overrides.periodEnd
        : new Date('2026-06-14T00:00:00.000Z'),
    readAt: overrides.readAt !== undefined ? overrides.readAt : null,
    createdAt: overrides.createdAt ?? new Date('2026-06-14T18:00:00.000Z'),
    authorId,
    recipientId,
    author: { id: authorId, username: 'alice' },
    recipient: { id: recipientId, username: 'prof_wang' },
  };
}

describe('ReportsService', () => {
  let service: ReportsService;
  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let reportFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let reportFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let reportUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let reportCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let notifyMock: jest.Mock<Promise<void>, [NotifyInput[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    userFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    userFindFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    reportFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    reportFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    reportUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    reportCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    notifyMock = jest.fn<Promise<void>, [NotifyInput[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ReportsService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findMany: userFindManyMock,
              findFirst: userFindFirstMock,
            },
            report: {
              findMany: reportFindManyMock,
              findUnique: reportFindUniqueMock,
              update: reportUpdateMock,
              create: reportCreateMock,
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

    service = moduleRef.get(ReportsService);
  });

  describe('recipients', () => {
    it('queries active reviewers excluding current user and returns rows directly', async () => {
      const rows = [
        {
          id: 'u-prof',
          username: 'prof_wang',
          department: { name: '计算机系' },
        },
      ];
      userFindManyMock.mockResolvedValue(rows);

      await expect(service.recipients('u-1')).resolves.toEqual(rows);
      expect(userFindManyMock).toHaveBeenCalledWith({
        where: { ...recipientWhere, id: { not: 'u-1' } },
        select: {
          id: true,
          username: true,
          department: { select: { name: true } },
        },
        orderBy: { username: 'asc' },
      });
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('throws BadRequestException for invalid scope without querying Prisma', async () => {
      await expect(service.list('u-1', 'all')).rejects.toThrow(
        new BadRequestException('scope 只能是 mine 或 inbox'),
      );
      await expect(service.list('u-1', '')).rejects.toThrow(
        new BadRequestException('scope 只能是 mine 或 inbox'),
      );

      expect(reportFindManyMock).not.toHaveBeenCalled();
    });

    it('lists authored reports for mine and received reports for inbox without marking readAt', async () => {
      const row = makeReportRow();
      reportFindManyMock.mockResolvedValue([row]);

      const mineRes = await service.list('u-author', 'mine');
      expect(reportFindManyMock).toHaveBeenLastCalledWith({
        where: { authorId: 'u-author' },
        include: reportInclude,
        orderBy: { createdAt: 'desc' },
      });
      expect(mineRes).toEqual([
        {
          id: row.id,
          title: row.title,
          content: row.content,
          periodStart: row.periodStart,
          periodEnd: row.periodEnd,
          readAt: row.readAt,
          createdAt: row.createdAt,
          author: row.author,
          recipient: row.recipient,
        },
      ]);
      expect(mineRes[0]).not.toHaveProperty('authorId');
      expect(mineRes[0]).not.toHaveProperty('recipientId');

      await service.list('u-recipient', 'inbox');
      expect(reportFindManyMock).toHaveBeenLastCalledWith({
        where: { recipientId: 'u-recipient' },
        include: reportInclude,
        orderBy: { createdAt: 'desc' },
      });
      expect(reportUpdateMock).not.toHaveBeenCalled();
    });
  });

  describe('get', () => {
    it('throws NotFoundException when report does not exist and ForbiddenException for unrelated user', async () => {
      reportFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.get('rp-missing', 'u-1')).rejects.toThrow(
        new NotFoundException('汇报不存在'),
      );

      reportFindUniqueMock.mockResolvedValueOnce(makeReportRow());
      await expect(service.get('rp-1', 'u-outsider')).rejects.toThrow(
        new ForbiddenException('无权查看这份汇报'),
      );

      expect(reportUpdateMock).not.toHaveBeenCalled();
    });

    it('does not update readAt when author views unread report or recipient views already-read report', async () => {
      const unreadRow = makeReportRow({ readAt: null });
      reportFindUniqueMock.mockResolvedValueOnce(unreadRow);

      const asAuthor = await service.get('rp-1', 'u-author');
      expect(reportFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'rp-1' },
        include: reportInclude,
      });
      expect(reportUpdateMock).not.toHaveBeenCalled();
      expect(asAuthor.readAt).toBeNull();
      expect(asAuthor).not.toHaveProperty('authorId');

      const readTime = new Date('2026-06-15T09:00:00.000Z');
      const readRow = makeReportRow({ readAt: readTime });
      reportFindUniqueMock.mockResolvedValueOnce(readRow);

      const asRecipientRead = await service.get('rp-1', 'u-recipient');
      expect(reportUpdateMock).not.toHaveBeenCalled();
      expect(asRecipientRead.readAt).toEqual(readTime);
    });

    it('marks readAt on first view by recipient and returns updated view model', async () => {
      const unreadRow = makeReportRow({ readAt: null });
      const readTime = new Date('2026-06-15T12:00:00.000Z');
      const updatedRow = makeReportRow({ readAt: readTime });
      reportFindUniqueMock.mockResolvedValueOnce(unreadRow);
      reportUpdateMock.mockResolvedValueOnce(updatedRow);

      const res = await service.get('rp-1', 'u-recipient');

      expect(reportUpdateMock).toHaveBeenCalledWith({
        where: { id: 'rp-1' },
        data: { readAt: expect.any(Date) as unknown },
        include: reportInclude,
      });
      expect(res.readAt).toEqual(readTime);
      expect(res).not.toHaveProperty('authorId');
      expect(res).not.toHaveProperty('recipientId');
    });
  });

  describe('create', () => {
    it('rejects blank title or content, self-recipient, and periodEnd < periodStart before querying Prisma', async () => {
      await expect(
        service.create('u-1', {
          title: '   ',
          content: '正文',
          recipientId: 'u-prof',
        }),
      ).rejects.toThrow(new BadRequestException('请填写标题和内容'));

      await expect(
        service.create('u-1', {
          title: '周报',
          content: '   ',
          recipientId: 'u-prof',
        }),
      ).rejects.toThrow(new BadRequestException('请填写标题和内容'));

      await expect(
        service.create('u-1', {
          title: '周报',
          content: '正文',
          recipientId: 'u-1',
        }),
      ).rejects.toThrow(new BadRequestException('不能把汇报交给自己'));

      await expect(
        service.create('u-1', {
          title: '周报',
          content: '正文',
          periodStart: new Date('2026-06-15T00:00:00.000Z'),
          periodEnd: new Date('2026-06-14T23:59:59.000Z'),
          recipientId: 'u-prof',
        }),
      ).rejects.toThrow(new BadRequestException('结束日期不能早于开始日期'));

      expect(userFindFirstMock).not.toHaveBeenCalled();
      expect(reportCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('rejects missing, disabled, or non-reviewer recipient without creating report', async () => {
      userFindFirstMock.mockResolvedValue(null);

      await expect(
        service.create('u-1', {
          title: '周报',
          content: '正文',
          recipientId: 'u-invalid',
        }),
      ).rejects.toThrow(
        new BadRequestException('请选择在职的教师或实验室管理员'),
      );

      expect(userFindFirstMock).toHaveBeenCalledWith({
        where: { ...recipientWhere, id: 'u-invalid' },
        select: { id: true, username: true },
      });
      expect(reportCreateMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('creates report with trimmed fields, accepts same-UTC-day and partial dates, notifies & writes audit log', async () => {
      const start = new Date('2026-06-15T20:00:00.000Z');
      const end = new Date('2026-06-15T01:00:00.000Z');
      const created = makeReportRow({
        id: 'rp-new',
        title: '第3周周报',
        content: '完成联调',
        periodStart: start,
        periodEnd: end,
        authorId: 'u-1',
        recipientId: 'u-prof',
      });
      userFindFirstMock.mockResolvedValueOnce({
        id: 'u-prof',
        username: 'prof_wang',
      });
      reportCreateMock.mockResolvedValueOnce(created);
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.create('u-1', {
        title: '  第3周周报  ',
        content: '  完成联调  ',
        periodStart: start,
        periodEnd: end,
        recipientId: 'u-prof',
      });

      expect(reportCreateMock).toHaveBeenLastCalledWith({
        data: {
          title: '第3周周报',
          content: '完成联调',
          periodStart: start,
          periodEnd: end,
          authorId: 'u-1',
          recipientId: 'u-prof',
        },
        include: reportInclude,
      });
      expect(notifyMock).toHaveBeenLastCalledWith([
        {
          userId: 'u-prof',
          type: 'report.received',
          title: '收到汇报「第3周周报」',
          link: '/reports?id=rp-new',
          targetKey: 'rp-new',
        },
      ]);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'u-1',
        'report.create',
        'report',
        'rp-new',
        '提交了汇报「第3周周报」，接收人 prof_wang',
      );
      expect(res).not.toHaveProperty('authorId');
      expect(res).not.toHaveProperty('recipientId');

      userFindFirstMock.mockResolvedValueOnce({
        id: 'u-prof',
        username: 'prof_wang',
      });
      reportCreateMock.mockResolvedValueOnce(
        makeReportRow({ periodStart: start, periodEnd: null }),
      );
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.create('u-1', {
        title: '仅开始日期',
        content: '正文',
        periodStart: start,
        recipientId: 'u-prof',
      });

      userFindFirstMock.mockResolvedValueOnce({
        id: 'u-prof',
        username: 'prof_wang',
      });
      reportCreateMock.mockResolvedValueOnce(
        makeReportRow({ periodStart: null, periodEnd: end }),
      );
      notifyMock.mockResolvedValueOnce(undefined);
      auditWriteMock.mockResolvedValueOnce(undefined);

      await service.create('u-1', {
        title: '仅结束日期',
        content: '正文',
        periodEnd: end,
        recipientId: 'u-prof',
      });

      expect(reportCreateMock).toHaveBeenLastCalledWith({
        data: {
          title: '仅结束日期',
          content: '正文',
          periodStart: undefined,
          periodEnd: end,
          authorId: 'u-1',
          recipientId: 'u-prof',
        },
        include: reportInclude,
      });
    });
  });
});
