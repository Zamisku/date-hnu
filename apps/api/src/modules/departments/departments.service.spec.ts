import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DepartmentsService } from './departments.service';

interface DepartmentRow {
  id: string;
  name: string;
  parentId: string | null;
}

describe('DepartmentsService', () => {
  let service: DepartmentsService;
  let deptFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let deptFindUniqueMock: jest.Mock<Promise<DepartmentRow | null>, [unknown]>;
  let deptCreateMock: jest.Mock<Promise<DepartmentRow>, [unknown]>;
  let deptCountMock: jest.Mock<Promise<number>, [unknown]>;
  let deptDeleteMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userCountMock: jest.Mock<Promise<number>, [unknown]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;

  beforeEach(async () => {
    deptFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    deptFindUniqueMock = jest.fn<Promise<DepartmentRow | null>, [unknown]>();
    deptCreateMock = jest.fn<Promise<DepartmentRow>, [unknown]>();
    deptCountMock = jest.fn<Promise<number>, [unknown]>();
    deptDeleteMock = jest.fn<Promise<unknown>, [unknown]>();
    userCountMock = jest.fn<Promise<number>, [unknown]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      providers: [
        DepartmentsService,
        {
          provide: PrismaService,
          useValue: {
            department: {
              findMany: deptFindManyMock,
              findUnique: deptFindUniqueMock,
              create: deptCreateMock,
              count: deptCountMock,
              delete: deptDeleteMock,
            },
            user: {
              count: userCountMock,
            },
          },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
      ],
    }).compile();

    service = moduleRef.get(DepartmentsService);
  });

  describe('list', () => {
    it('queries departments ordered by name asc with user count', async () => {
      const rows = [
        {
          id: 'd-1',
          name: 'AI组',
          parentId: null,
          _count: { users: 5 },
        },
        {
          id: 'd-2',
          name: 'NLP小组',
          parentId: 'd-1',
          _count: { users: 2 },
        },
      ];
      deptFindManyMock.mockResolvedValue(rows);

      await expect(service.list()).resolves.toEqual(rows);
      expect(deptFindManyMock).toHaveBeenCalledWith({
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          parentId: true,
          _count: { select: { users: true } },
        },
      });
    });
  });

  describe('create', () => {
    it('creates a root department without parent lookup and writes audit log', async () => {
      const created = { id: 'd-1', name: '研发部', parentId: null };
      deptCreateMock.mockResolvedValue(created);
      auditWriteMock.mockResolvedValue(undefined);

      await expect(
        service.create('actor-1', { name: '研发部' }),
      ).resolves.toEqual(created);

      expect(deptFindUniqueMock).not.toHaveBeenCalled();
      expect(deptCreateMock).toHaveBeenCalledWith({
        data: { name: '研发部', parentId: undefined },
        select: { id: true, name: true, parentId: true },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'actor-1',
        'department.create',
        'department',
        'd-1',
        '创建了部门「研发部」',
      );
    });

    it('verifies parent department exists when parentId is provided', async () => {
      deptFindUniqueMock.mockResolvedValue({
        id: 'd-parent',
        name: '研发部',
        parentId: null,
      });
      const created = { id: 'd-child', name: 'NLP组', parentId: 'd-parent' };
      deptCreateMock.mockResolvedValue(created);
      auditWriteMock.mockResolvedValue(undefined);

      await expect(
        service.create('actor-1', { name: 'NLP组', parentId: 'd-parent' }),
      ).resolves.toEqual(created);

      expect(deptFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'd-parent' },
      });
      expect(deptCreateMock).toHaveBeenCalledWith({
        data: { name: 'NLP组', parentId: 'd-parent' },
        select: { id: true, name: true, parentId: true },
      });
      expect(auditWriteMock).toHaveBeenCalledWith(
        'actor-1',
        'department.create',
        'department',
        'd-child',
        '创建了部门「NLP组」',
      );
    });

    it('throws NotFoundException when parent department does not exist', async () => {
      deptFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.create('actor-1', { name: 'NLP组', parentId: 'missing' }),
      ).rejects.toThrow(new NotFoundException('部门不存在'));

      expect(deptCreateMock).not.toHaveBeenCalled();
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('maps Prisma P2002 to BadRequestException and rethrows other errors', async () => {
      deptCreateMock.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['name'] },
        }),
      );

      await expect(
        service.create('actor-1', { name: '研发部' }),
      ).rejects.toThrow(new BadRequestException('已有同名部门'));
      expect(auditWriteMock).not.toHaveBeenCalled();

      const otherPrismaErr = new Prisma.PrismaClientKnownRequestError(
        'FK constraint',
        {
          code: 'P2003',
          clientVersion: '6.19.3',
        },
      );
      deptCreateMock.mockRejectedValueOnce(otherPrismaErr);
      await expect(
        service.create('actor-1', { name: '研发部' }),
      ).rejects.toThrow(otherPrismaErr);

      const genericErr = new Error('db error');
      deptCreateMock.mockRejectedValueOnce(genericErr);
      await expect(
        service.create('actor-1', { name: '研发部' }),
      ).rejects.toThrow(genericErr);
    });
  });

  describe('remove', () => {
    it('deletes empty leaf department and does not write audit log', async () => {
      deptFindUniqueMock.mockResolvedValue({
        id: 'd-1',
        name: 'AI组',
        parentId: null,
      });
      userCountMock.mockResolvedValue(0);
      deptCountMock.mockResolvedValue(0);
      deptDeleteMock.mockResolvedValue({ id: 'd-1' });

      await expect(service.remove('d-1')).resolves.toEqual({ ok: true });

      expect(deptFindUniqueMock).toHaveBeenCalledWith({
        where: { id: 'd-1' },
      });
      expect(userCountMock).toHaveBeenCalledWith({
        where: { departmentId: 'd-1' },
      });
      expect(deptCountMock).toHaveBeenCalledWith({
        where: { parentId: 'd-1' },
      });
      expect(deptDeleteMock).toHaveBeenCalledWith({ where: { id: 'd-1' } });
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when department does not exist', async () => {
      deptFindUniqueMock.mockResolvedValue(null);

      await expect(service.remove('missing')).rejects.toThrow(
        new NotFoundException('部门不存在'),
      );
      expect(userCountMock).not.toHaveBeenCalled();
      expect(deptCountMock).not.toHaveBeenCalled();
      expect(deptDeleteMock).not.toHaveBeenCalled();
    });

    it('rejects deleting department that still has members', async () => {
      deptFindUniqueMock.mockResolvedValue({
        id: 'd-1',
        name: 'AI组',
        parentId: null,
      });
      userCountMock.mockResolvedValue(2);

      await expect(service.remove('d-1')).rejects.toThrow(
        new BadRequestException('该部门下还有成员，不能删除'),
      );
      expect(deptCountMock).not.toHaveBeenCalled();
      expect(deptDeleteMock).not.toHaveBeenCalled();
    });

    it('rejects deleting department that still has child departments', async () => {
      deptFindUniqueMock.mockResolvedValue({
        id: 'd-1',
        name: 'AI组',
        parentId: null,
      });
      userCountMock.mockResolvedValue(0);
      deptCountMock.mockResolvedValue(1);

      await expect(service.remove('d-1')).rejects.toThrow(
        new BadRequestException('请先删除下级部门'),
      );
      expect(deptDeleteMock).not.toHaveBeenCalled();
    });
  });
});
