import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PersonalTaskStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PersonalTasksService } from './personal-tasks.service';

function makeTaskRow(
  overrides: Partial<{
    id: string;
    ownerId: string;
    title: string;
    description: string;
    status: PersonalTaskStatus;
    dueDate: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }> = {},
) {
  return {
    id: overrides.id ?? 'pt-1',
    ownerId: overrides.ownerId ?? 'u-1',
    title: overrides.title ?? '读论文',
    description: overrides.description ?? '第3节',
    status: overrides.status ?? 'todo',
    dueDate:
      overrides.dueDate !== undefined
        ? overrides.dueDate
        : new Date('2026-06-20T00:00:00.000Z'),
    createdAt: overrides.createdAt ?? new Date('2026-06-10T00:00:00.000Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-06-10T00:00:00.000Z'),
  };
}

describe('PersonalTasksService', () => {
  let service: PersonalTasksService;
  let findManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let createMock: jest.Mock<Promise<unknown>, [unknown]>;
  let findFirstMock: jest.Mock<Promise<unknown>, [unknown]>;
  let updateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let deleteMock: jest.Mock<Promise<unknown>, [unknown]>;

  beforeEach(async () => {
    findManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    createMock = jest.fn<Promise<unknown>, [unknown]>();
    findFirstMock = jest.fn<Promise<unknown>, [unknown]>();
    updateMock = jest.fn<Promise<unknown>, [unknown]>();
    deleteMock = jest.fn<Promise<unknown>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        PersonalTasksService,
        {
          provide: PrismaService,
          useValue: {
            personalTask: {
              findMany: findManyMock,
              create: createMock,
              findFirst: findFirstMock,
              update: updateMock,
              delete: deleteMock,
            },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(PersonalTasksService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('list', () => {
    it('queries user tasks ordered by createdAt desc, strips ownerId, and computes overdue accurately', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      findManyMock.mockResolvedValue([
        makeTaskRow({
          id: 'pt-overdue-todo',
          status: 'todo',
          dueDate: new Date('2026-06-14T00:00:00.000Z'),
        }),
        makeTaskRow({
          id: 'pt-overdue-doing',
          status: 'doing',
          dueDate: new Date('2026-06-14T00:00:00.000Z'),
        }),
        makeTaskRow({
          id: 'pt-past-done',
          status: 'done',
          dueDate: new Date('2026-06-14T00:00:00.000Z'),
        }),
        makeTaskRow({
          id: 'pt-today',
          status: 'todo',
          dueDate: new Date('2026-06-15T00:00:00.000Z'),
        }),
        makeTaskRow({
          id: 'pt-future',
          status: 'todo',
          dueDate: new Date('2026-06-16T00:00:00.000Z'),
        }),
        makeTaskRow({
          id: 'pt-null-due',
          status: 'doing',
          dueDate: null,
        }),
      ]);

      const result = await service.list('u-1');

      expect(findManyMock).toHaveBeenCalledWith({
        where: { ownerId: 'u-1' },
        orderBy: { createdAt: 'desc' },
      });
      expect(result.map((r) => [r.id, r.overdue])).toEqual([
        ['pt-overdue-todo', true],
        ['pt-overdue-doing', true],
        ['pt-past-done', false],
        ['pt-today', false],
        ['pt-future', false],
        ['pt-null-due', false],
      ]);
      expect(result[0]).not.toHaveProperty('ownerId');
    });
  });

  describe('create', () => {
    it('throws BadRequestException for blank title before calling Prisma', async () => {
      await expect(service.create('u-1', { title: '   ' })).rejects.toThrow(
        new BadRequestException('请填写标题'),
      );
      await expect(service.create('u-1', { title: '' })).rejects.toThrow(
        new BadRequestException('请填写标题'),
      );

      expect(createMock).not.toHaveBeenCalled();
    });

    it('creates task with defaults for omitted description/status and strips ownerId', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      const row = makeTaskRow({
        id: 'pt-new',
        title: '写实验记录',
        description: '',
        status: 'todo',
        dueDate: null,
      });
      createMock.mockResolvedValueOnce(row);

      const res = await service.create('u-1', { title: '  写实验记录  ' });

      expect(createMock).toHaveBeenCalledWith({
        data: {
          ownerId: 'u-1',
          title: '写实验记录',
          description: '',
          status: 'todo',
          dueDate: undefined,
        },
      });
      expect(res).toEqual({
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        dueDate: null,
        overdue: false,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      expect(res).not.toHaveProperty('ownerId');
    });

    it('trims description and preserves explicit status and dueDate', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      const past = new Date('2026-06-10T00:00:00.000Z');
      const row = makeTaskRow({
        id: 'pt-2',
        title: '补数据',
        description: '补充对照组',
        status: 'doing',
        dueDate: past,
      });
      createMock.mockResolvedValueOnce(row);

      const res = await service.create('u-1', {
        title: '补数据',
        description: '  补充对照组  ',
        status: 'doing',
        dueDate: past,
      });

      expect(createMock).toHaveBeenCalledWith({
        data: {
          ownerId: 'u-1',
          title: '补数据',
          description: '补充对照组',
          status: 'doing',
          dueDate: past,
        },
      });
      expect(res.overdue).toBe(true);
    });
  });

  describe('update', () => {
    it('checks ownership first and throws NotFoundException for missing or non-owned task even when title is blank', async () => {
      findFirstMock.mockResolvedValueOnce(null);

      await expect(
        service.update('pt-missing', 'u-other', { title: '   ' }),
      ).rejects.toThrow(new NotFoundException('任务不存在'));

      expect(findFirstMock).toHaveBeenCalledWith({
        where: { id: 'pt-missing', ownerId: 'u-other' },
        select: { id: true },
      });
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('throws BadRequestException when owned task is updated with whitespace-only title', async () => {
      findFirstMock.mockResolvedValueOnce({ id: 'pt-1' });

      await expect(
        service.update('pt-1', 'u-1', { title: '   ' }),
      ).rejects.toThrow(new BadRequestException('请填写标题'));

      expect(updateMock).not.toHaveBeenCalled();
    });

    it('updates only provided fields, supports dueDate: null clearing and empty patch, and returns view model', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

      const nextDue = new Date('2026-06-25T00:00:00.000Z');
      findFirstMock.mockResolvedValueOnce({ id: 'pt-1' });
      updateMock.mockResolvedValueOnce(
        makeTaskRow({
          title: '更新标题',
          description: '更新内容',
          status: 'doing',
          dueDate: nextDue,
        }),
      );

      const res1 = await service.update('pt-1', 'u-1', {
        title: '  更新标题  ',
        description: '  更新内容  ',
        status: 'doing',
        dueDate: nextDue,
      });
      expect(updateMock).toHaveBeenLastCalledWith({
        where: { id: 'pt-1' },
        data: {
          title: '更新标题',
          description: '更新内容',
          status: 'doing',
          dueDate: nextDue,
        },
      });
      expect(res1.overdue).toBe(false);
      expect(res1).not.toHaveProperty('ownerId');

      findFirstMock.mockResolvedValueOnce({ id: 'pt-1' });
      updateMock.mockResolvedValueOnce(
        makeTaskRow({ description: '', dueDate: null }),
      );
      await service.update('pt-1', 'u-1', {
        description: '   ',
        dueDate: null,
      });
      expect(updateMock).toHaveBeenLastCalledWith({
        where: { id: 'pt-1' },
        data: { description: '', dueDate: null },
      });

      findFirstMock.mockResolvedValueOnce({ id: 'pt-1' });
      updateMock.mockResolvedValueOnce(makeTaskRow());
      await service.update('pt-1', 'u-1', {});
      expect(updateMock).toHaveBeenLastCalledWith({
        where: { id: 'pt-1' },
        data: {},
      });
    });
  });

  describe('remove', () => {
    it('throws NotFoundException when task is missing or not owned without deleting', async () => {
      findFirstMock.mockResolvedValueOnce(null);

      await expect(service.remove('pt-1', 'u-other')).rejects.toThrow(
        new NotFoundException('任务不存在'),
      );
      expect(deleteMock).not.toHaveBeenCalled();
    });

    it('deletes owned task and returns { ok: true }', async () => {
      findFirstMock.mockResolvedValueOnce({ id: 'pt-1' });
      deleteMock.mockResolvedValueOnce({ id: 'pt-1' });

      await expect(service.remove('pt-1', 'u-1')).resolves.toEqual({
        ok: true,
      });
      expect(findFirstMock).toHaveBeenCalledWith({
        where: { id: 'pt-1', ownerId: 'u-1' },
        select: { id: true },
      });
      expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'pt-1' } });
    });
  });
});
