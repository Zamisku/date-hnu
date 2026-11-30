import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BountyStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BountiesService } from './bounties.service';

interface BountyRecord {
  id: string;
  title: string;
  description: string;
  deadline: Date | null;
  status: BountyStatus;
  posterId: string;
  projectId: string | null;
  claimedById: string | null;
  claimedAt: Date | null;
  createdAt: Date;
}

function makeBounty(overrides: Partial<BountyRecord> = {}): BountyRecord {
  return {
    id: 'b-1',
    title: '自动化评测脚本',
    description: '支持批量对比实验结果',
    deadline: new Date('2026-12-31T00:00:00.000Z'),
    status: 'open',
    posterId: 'u-poster',
    projectId: null,
    claimedById: null,
    claimedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('BountiesService', () => {
  let service: BountiesService;
  let bountyFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let bountyFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let bountyCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let bountyUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let txProjectCreateMock: jest.Mock<Promise<{ id: string }>, [unknown]>;
  let txBountyUpdateManyMock: jest.Mock<Promise<{ count: number }>, [unknown]>;
  let transactionMock: jest.Mock<
    Promise<unknown>,
    [(tx: unknown) => Promise<unknown>]
  >;
  let notifyMock: jest.Mock<Promise<void>, [unknown[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    bountyFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    bountyFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    bountyCreateMock = jest.fn<Promise<unknown>, [unknown]>();
    bountyUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    txProjectCreateMock = jest.fn<Promise<{ id: string }>, [unknown]>();
    txBountyUpdateManyMock = jest.fn<Promise<{ count: number }>, [unknown]>();
    transactionMock = jest.fn<
      Promise<unknown>,
      [(tx: unknown) => Promise<unknown>]
    >((cb) =>
      cb({
        project: { create: txProjectCreateMock },
        bounty: { updateMany: txBountyUpdateManyMock },
      }),
    );
    notifyMock = jest.fn<Promise<void>, [unknown[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        BountiesService,
        {
          provide: PrismaService,
          useValue: {
            bounty: {
              findMany: bountyFindManyMock,
              findUnique: bountyFindUniqueMock,
              create: bountyCreateMock,
              update: bountyUpdateMock,
            },
            $transaction: transactionMock,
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

    service = moduleRef.get(BountiesService);
  });

  describe('list', () => {
    it('queries bounties ordered by createdAt desc', async () => {
      const rows = [{ id: 'b-1', title: 'Test' }];
      bountyFindManyMock.mockResolvedValue(rows);

      await expect(service.list()).resolves.toEqual(rows);
      expect(bountyFindManyMock).toHaveBeenCalledWith({
        select: expect.any(Object) as unknown,
        orderBy: { createdAt: 'desc' },
      });
    });
  });

  describe('create', () => {
    it('defaults description to "", writes audit log, and does not send notifications', async () => {
      const created = { id: 'b-1', title: '新悬赏', description: '' };
      bountyCreateMock.mockResolvedValue(created);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.create('u-poster', { title: '新悬赏' });

      expect(bountyCreateMock).toHaveBeenCalledWith({
        data: {
          title: '新悬赏',
          description: '',
          deadline: undefined,
          posterId: 'u-poster',
        },
        select: expect.any(Object) as unknown,
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-poster',
        'bounty.create',
        'bounty',
        'b-1',
        '发布了悬赏「新悬赏」',
      );
      expect(notifyMock).not.toHaveBeenCalled();
      expect(res).toEqual(created);
    });

    it('persists provided description and deadline', async () => {
      const deadline = new Date('2026-12-01T00:00:00.000Z');
      bountyCreateMock.mockResolvedValue({ id: 'b-2', title: '带截止日期' });
      auditWriteMock.mockResolvedValue(undefined);

      await service.create('u-poster', {
        title: '带截止日期',
        description: '详细说明',
        deadline,
      });

      expect(bountyCreateMock).toHaveBeenCalledWith({
        data: {
          title: '带截止日期',
          description: '详细说明',
          deadline,
          posterId: 'u-poster',
        },
        select: expect.any(Object) as unknown,
      });
    });
  });

  describe('claim', () => {
    it('throws NotFoundException when bounty does not exist', async () => {
      bountyFindUniqueMock.mockResolvedValue(null);

      await expect(service.claim('missing', 'u-claimer')).rejects.toThrow(
        new NotFoundException('悬赏不存在'),
      );
      expect(transactionMock).not.toHaveBeenCalled();
    });

    it('throws BadRequestException when bounty is already claimed or closed, or self-claimed', async () => {
      bountyFindUniqueMock.mockResolvedValueOnce(
        makeBounty({ status: 'claimed' }),
      );
      await expect(service.claim('b-1', 'u-claimer')).rejects.toThrow(
        new BadRequestException('该悬赏已被认领或已关闭'),
      );

      bountyFindUniqueMock.mockResolvedValueOnce(
        makeBounty({ status: 'closed' }),
      );
      await expect(service.claim('b-1', 'u-claimer')).rejects.toThrow(
        new BadRequestException('该悬赏已被认领或已关闭'),
      );

      bountyFindUniqueMock.mockResolvedValueOnce(
        makeBounty({ status: 'open', posterId: 'u-poster' }),
      );
      await expect(service.claim('b-1', 'u-poster')).rejects.toThrow(
        new BadRequestException('不能认领自己发布的悬赏'),
      );
      expect(transactionMock).not.toHaveBeenCalled();
    });

    it('throws BadRequestException on concurrent claim race when updateMany returns count 0', async () => {
      bountyFindUniqueMock.mockResolvedValue(makeBounty({ status: 'open' }));
      txProjectCreateMock.mockResolvedValue({ id: 'p-race' });
      txBountyUpdateManyMock.mockResolvedValue({ count: 0 });

      await expect(service.claim('b-1', 'u-claimer')).rejects.toThrow(
        new BadRequestException('该悬赏刚被他人认领'),
      );
      expect(notifyMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('creates project with claimer as owner and poster as viewer, updates bounty, notifies poster, and writes audit log', async () => {
      const bounty = makeBounty({ status: 'open' });
      bountyFindUniqueMock.mockResolvedValue(bounty);
      txProjectCreateMock.mockResolvedValue({ id: 'p-created' });
      txBountyUpdateManyMock.mockResolvedValue({ count: 1 });
      notifyMock.mockResolvedValue(undefined);
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.claim('b-1', 'u-claimer');

      expect(txProjectCreateMock).toHaveBeenCalledWith({
        data: {
          name: '自动化评测脚本',
          description: '支持批量对比实验结果',
          endDate: bounty.deadline,
          ownerId: 'u-claimer',
          members: {
            create: [
              { userId: 'u-claimer', projectRole: 'owner' },
              { userId: 'u-poster', projectRole: 'viewer' },
            ],
          },
        },
      });
      expect(txBountyUpdateManyMock).toHaveBeenCalledWith({
        where: { id: 'b-1', status: 'open' },
        data: {
          status: 'claimed',
          claimedById: 'u-claimer',
          claimedAt: expect.any(Date) as Date,
          projectId: 'p-created',
        },
      });
      expect(notifyMock).toHaveBeenCalledWith([
        {
          userId: 'u-poster',
          type: 'bounty.claimed',
          title: '悬赏已被认领：自动化评测脚本',
          link: '/projects/p-created',
          targetKey: 'b-1',
        },
      ]);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-claimer',
        'bounty.claim',
        'bounty',
        'b-1',
        '认领了悬赏「自动化评测脚本」，并创建了项目',
      );
      expect(res).toEqual({ projectId: 'p-created' });
    });
  });

  describe('close', () => {
    it('throws NotFoundException, ForbiddenException, or BadRequestException on invalid close attempts', async () => {
      bountyFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.close('missing', 'u-poster')).rejects.toThrow(
        new NotFoundException('悬赏不存在'),
      );

      bountyFindUniqueMock.mockResolvedValueOnce(
        makeBounty({ posterId: 'u-poster' }),
      );
      await expect(service.close('b-1', 'u-other')).rejects.toThrow(
        new ForbiddenException('只有发布人可以关闭悬赏'),
      );

      bountyFindUniqueMock.mockResolvedValueOnce(
        makeBounty({ posterId: 'u-poster', status: 'claimed' }),
      );
      await expect(service.close('b-1', 'u-poster')).rejects.toThrow(
        new BadRequestException('只有招募中的悬赏可以关闭'),
      );

      bountyFindUniqueMock.mockResolvedValueOnce(
        makeBounty({ posterId: 'u-poster', status: 'closed' }),
      );
      await expect(service.close('b-1', 'u-poster')).rejects.toThrow(
        new BadRequestException('只有招募中的悬赏可以关闭'),
      );
      expect(bountyUpdateMock).not.toHaveBeenCalled();
    });

    it('closes open bounty by poster without writing audit log or sending notifications', async () => {
      bountyFindUniqueMock.mockResolvedValue(
        makeBounty({ posterId: 'u-poster', status: 'open' }),
      );
      const closed = { id: 'b-1', status: 'closed' };
      bountyUpdateMock.mockResolvedValue(closed);

      await expect(service.close('b-1', 'u-poster')).resolves.toEqual(closed);
      expect(bountyUpdateMock).toHaveBeenCalledWith({
        where: { id: 'b-1' },
        data: { status: 'closed' },
        select: expect.any(Object) as unknown,
      });
      expect(auditWriteMock).not.toHaveBeenCalled();
      expect(notifyMock).not.toHaveBeenCalled();
    });
  });
});
