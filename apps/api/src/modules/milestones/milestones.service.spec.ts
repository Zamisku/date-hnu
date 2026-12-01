import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MilestonesService } from './milestones.service';

interface MilestoneRow {
  id: string;
  projectId: string;
  name: string;
  startDate: Date | null;
  dueDate: Date | null;
  sortOrder: number;
  tasks: { status: string }[];
  project?: { id: string; name: string };
}

function makeMilestoneRow(overrides: Partial<MilestoneRow> = {}): MilestoneRow {
  return {
    id: 'm-1',
    projectId: 'p-1',
    name: 'M1 原型交付',
    startDate: null,
    dueDate: new Date('2099-01-01T00:00:00.000Z'),
    sortOrder: 0,
    tasks: [],
    ...overrides,
  };
}

describe('MilestonesService', () => {
  let service: MilestonesService;
  let milestoneFindManyMock: jest.Mock<Promise<MilestoneRow[]>, [unknown]>;
  let milestoneFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let milestoneAggregateMock: jest.Mock<
    Promise<{ _max: { sortOrder: number | null } }>,
    [unknown]
  >;
  let milestoneCreateMock: jest.Mock<Promise<MilestoneRow>, [unknown]>;
  let milestoneUpdateMock: jest.Mock<Promise<MilestoneRow>, [unknown]>;
  let milestoneDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let projectFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    milestoneFindManyMock = jest.fn<Promise<MilestoneRow[]>, [unknown]>();
    milestoneFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    milestoneAggregateMock = jest.fn<
      Promise<{ _max: { sortOrder: number | null } }>,
      [unknown]
    >();
    milestoneCreateMock = jest.fn<Promise<MilestoneRow>, [unknown]>();
    milestoneUpdateMock = jest.fn<Promise<MilestoneRow>, [unknown]>();
    milestoneDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    projectFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    memberFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        MilestonesService,
        {
          provide: PrismaService,
          useValue: {
            milestone: {
              findMany: milestoneFindManyMock,
              findUnique: milestoneFindUniqueMock,
              aggregate: milestoneAggregateMock,
              create: milestoneCreateMock,
              update: milestoneUpdateMock,
              delete: milestoneDeleteMock,
            },
            project: { findUnique: projectFindUniqueMock },
            projectMember: { findUnique: memberFindUniqueMock },
          },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(MilestonesService);
  });

  describe('list', () => {
    it('queries milestones ordered by sortOrder/createdAt and maps progress, overdue, and open taskCount', async () => {
      const m1 = makeMilestoneRow({
        id: 'm-1',
        dueDate: new Date('2020-01-01T00:00:00.000Z'),
        tasks: [{ status: 'done' }, { status: 'doing' }, { status: 'closed' }],
      });
      const m2 = makeMilestoneRow({
        id: 'm-2',
        dueDate: new Date('2020-01-01T00:00:00.000Z'),
        sortOrder: 1,
        tasks: [{ status: 'done' }, { status: 'closed' }],
      });
      milestoneFindManyMock.mockResolvedValue([m1, m2]);

      const res = await service.list('p-1');

      expect(milestoneFindManyMock).toHaveBeenCalledWith({
        where: { projectId: 'p-1' },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { tasks: { select: { status: true } } },
      });
      expect(res).toEqual([
        {
          id: 'm-1',
          name: 'M1 原型交付',
          startDate: null,
          dueDate: m1.dueDate,
          sortOrder: 0,
          progress: 50,
          overdue: true,
          taskCount: 2,
        },
        {
          id: 'm-2',
          name: 'M1 原型交付',
          startDate: null,
          dueDate: m2.dueDate,
          sortOrder: 1,
          progress: 100,
          overdue: false,
          taskCount: 1,
        },
      ]);
    });

    it('returns empty list when project has no milestones', async () => {
      milestoneFindManyMock.mockResolvedValue([]);
      await expect(service.list('p-1')).resolves.toEqual([]);
    });
  });

  describe('create', () => {
    it('throws NotFoundException when project does not exist', async () => {
      projectFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.create('missing', 'u-1', { name: 'M1' }),
      ).rejects.toThrow(new NotFoundException('项目不存在'));
      expect(milestoneCreateMock).not.toHaveBeenCalled();
    });

    it('computes sortOrder from _max.sortOrder (null -> 0, 2 -> 3), writes audit, and returns view', async () => {
      projectFindUniqueMock.mockResolvedValue({ id: 'p-1', name: '项目A' });
      milestoneAggregateMock.mockResolvedValueOnce({
        _max: { sortOrder: null },
      });
      milestoneCreateMock.mockResolvedValueOnce(
        makeMilestoneRow({ id: 'm-1', sortOrder: 0, dueDate: null }),
      );
      auditWriteMock.mockResolvedValue(undefined);

      const first = await service.create('p-1', 'u-1', { name: 'M1 原型交付' });
      expect(milestoneCreateMock).toHaveBeenCalledWith({
        data: {
          projectId: 'p-1',
          name: 'M1 原型交付',
          startDate: undefined,
          dueDate: undefined,
          sortOrder: 0,
        },
        include: { tasks: { select: { status: true } } },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'milestone.create',
        'milestone',
        'm-1',
        '在项目「项目A」创建了里程碑「M1 原型交付」',
      );
      expect(first.sortOrder).toBe(0);

      milestoneAggregateMock.mockResolvedValueOnce({ _max: { sortOrder: 2 } });
      const start = new Date('2026-09-01T00:00:00.000Z');
      const due = new Date('2026-10-01T00:00:00.000Z');
      milestoneCreateMock.mockResolvedValueOnce(
        makeMilestoneRow({
          id: 'm-4',
          name: 'M4',
          sortOrder: 3,
          startDate: start,
          dueDate: due,
        }),
      );
      const second = await service.create('p-1', 'u-1', {
        name: 'M4',
        startDate: start,
        dueDate: due,
      });
      expect(milestoneCreateMock).toHaveBeenLastCalledWith({
        data: {
          projectId: 'p-1',
          name: 'M4',
          startDate: start,
          dueDate: due,
          sortOrder: 3,
        },
        include: { tasks: { select: { status: true } } },
      });
      expect(second.sortOrder).toBe(3);
      expect(second.startDate).toEqual(start);
    });

    it('rejects dueDate < startDate and allows same-day startDate === dueDate on create', async () => {
      await expect(
        service.create('p-1', 'u-1', {
          name: 'bad-ms',
          startDate: new Date('2026-07-10T00:00:00.000Z'),
          dueDate: new Date('2026-07-05T00:00:00.000Z'),
        }),
      ).rejects.toThrow(new BadRequestException('截止日期不能早于开始日期'));
      expect(milestoneCreateMock).not.toHaveBeenCalled();

      const sameDay = new Date('2026-07-10T00:00:00.000Z');
      projectFindUniqueMock.mockResolvedValueOnce({ id: 'p-1', name: '项目A' });
      milestoneAggregateMock.mockResolvedValueOnce({
        _max: { sortOrder: null },
      });
      milestoneCreateMock.mockResolvedValueOnce(
        makeMilestoneRow({ startDate: sameDay, dueDate: sameDay }),
      );
      auditWriteMock.mockResolvedValueOnce(undefined);

      const res = await service.create('p-1', 'u-1', {
        name: 'same-day',
        startDate: sameDay,
        dueDate: sameDay,
      });
      expect(res.startDate).toEqual(sameDay);
      expect(res.dueDate).toEqual(sameDay);
    });
  });

  describe('update', () => {
    it('throws NotFoundException when milestone does not exist', async () => {
      milestoneFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.update('missing', 'u-1', { name: 'New' }),
      ).rejects.toThrow(new NotFoundException('里程碑不存在'));
    });

    it('throws ForbiddenException when caller is not project owner', async () => {
      milestoneFindUniqueMock.mockResolvedValue(
        makeMilestoneRow({ project: { id: 'p-1', name: '项目A' } }),
      );
      memberFindUniqueMock.mockResolvedValueOnce(null);

      await expect(
        service.update('m-1', 'outsider', { name: 'New' }),
      ).rejects.toThrow(new ForbiddenException('只有项目负责人可以管理里程碑'));

      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'member' });
      await expect(
        service.update('m-1', 'u-2', { name: 'New' }),
      ).rejects.toThrow(new ForbiddenException('只有项目负责人可以管理里程碑'));
      expect(milestoneUpdateMock).not.toHaveBeenCalled();
    });

    it('updates milestone for owner, writes audit log, and returns view', async () => {
      milestoneFindUniqueMock.mockResolvedValue(
        makeMilestoneRow({ project: { id: 'p-1', name: '项目A' } }),
      );
      memberFindUniqueMock.mockResolvedValue({ projectRole: 'owner' });
      milestoneUpdateMock.mockResolvedValue(
        makeMilestoneRow({ name: 'M1 终版', dueDate: null }),
      );
      auditWriteMock.mockResolvedValue(undefined);

      const res = await service.update('m-1', 'u-1', {
        name: 'M1 终版',
        dueDate: null,
      });

      expect(milestoneUpdateMock).toHaveBeenCalledWith({
        where: { id: 'm-1' },
        data: { name: 'M1 终版', dueDate: null },
        include: { tasks: { select: { status: true } } },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'milestone.update',
        'milestone',
        'm-1',
        '修改了项目「项目A」的里程碑「M1 终版」',
      );
      expect(res.name).toBe('M1 终版');
      expect(res.dueDate).toBeNull();
    });

    it('validates effective startDate/dueDate range on update, allowing same-day and null clear', async () => {
      const existingStart = new Date('2026-07-10T00:00:00.000Z');
      const existingDue = new Date('2026-07-20T00:00:00.000Z');
      milestoneFindUniqueMock.mockResolvedValue(
        makeMilestoneRow({
          startDate: existingStart,
          dueDate: existingDue,
          project: { id: 'p-1', name: '项目A' },
        }),
      );
      memberFindUniqueMock.mockResolvedValue({ projectRole: 'owner' });

      await expect(
        service.update('m-1', 'u-1', {
          dueDate: new Date('2026-07-01T00:00:00.000Z'),
        }),
      ).rejects.toThrow(new BadRequestException('截止日期不能早于开始日期'));

      await expect(
        service.update('m-1', 'u-1', {
          startDate: new Date('2026-07-25T00:00:00.000Z'),
        }),
      ).rejects.toThrow(new BadRequestException('截止日期不能早于开始日期'));
      expect(milestoneUpdateMock).not.toHaveBeenCalled();

      // Same-day allowed
      milestoneUpdateMock.mockResolvedValueOnce(
        makeMilestoneRow({ startDate: existingDue, dueDate: existingDue }),
      );
      auditWriteMock.mockResolvedValue(undefined);
      const sameDayRes = await service.update('m-1', 'u-1', {
        startDate: existingDue,
      });
      expect(sameDayRes.startDate).toEqual(existingDue);

      // Clearing startDate to null allowed
      milestoneUpdateMock.mockResolvedValueOnce(
        makeMilestoneRow({ startDate: null, dueDate: existingDue }),
      );
      const cleared = await service.update('m-1', 'u-1', { startDate: null });
      expect(cleared.startDate).toBeNull();
    });
  });

  describe('remove', () => {
    it('throws NotFoundException when milestone does not exist', async () => {
      milestoneFindUniqueMock.mockResolvedValue(null);

      await expect(service.remove('missing', 'u-1')).rejects.toThrow(
        new NotFoundException('里程碑不存在'),
      );
    });

    it('throws ForbiddenException when caller is not project owner', async () => {
      milestoneFindUniqueMock.mockResolvedValue(
        makeMilestoneRow({ project: { id: 'p-1', name: '项目A' } }),
      );
      memberFindUniqueMock.mockResolvedValue({ projectRole: 'viewer' });

      await expect(service.remove('m-1', 'u-3')).rejects.toThrow(
        new ForbiddenException('只有项目负责人可以管理里程碑'),
      );
      expect(milestoneDeleteMock).not.toHaveBeenCalled();
    });

    it('deletes milestone, writes audit log, and returns { ok: true }', async () => {
      milestoneFindUniqueMock.mockResolvedValue(
        makeMilestoneRow({ project: { id: 'p-1', name: '项目A' } }),
      );
      memberFindUniqueMock.mockResolvedValue({ projectRole: 'owner' });
      milestoneDeleteMock.mockResolvedValue({});
      auditWriteMock.mockResolvedValue(undefined);

      await expect(service.remove('m-1', 'u-1')).resolves.toEqual({ ok: true });
      expect(milestoneDeleteMock).toHaveBeenCalledWith({
        where: { id: 'm-1' },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-1',
        'milestone.delete',
        'milestone',
        'm-1',
        '删除了项目「项目A」的里程碑「M1 原型交付」',
      );
    });
  });
});
