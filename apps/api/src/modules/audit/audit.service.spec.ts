import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from './audit.service';

describe('AuditService', () => {
  let service: AuditService;
  let createMock: jest.Mock<Promise<unknown>, [unknown]>;
  let findManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;

  beforeEach(async () => {
    createMock = jest.fn<Promise<unknown>, [unknown]>();
    findManyMock = jest.fn<Promise<unknown[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuditService,
        {
          provide: PrismaService,
          useValue: {
            auditLog: {
              create: createMock,
              findMany: findManyMock,
            },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(AuditService);
  });

  describe('write', () => {
    it('creates an audit log entry with actorId and returns it', async () => {
      const created = {
        id: 'a-1',
        actorId: 'u-1',
        action: 'project.create',
        entityType: 'project',
        entityId: 'p-1',
        summary: '创建了项目 Alpha',
      };
      createMock.mockResolvedValue(created);

      await expect(
        service.write(
          'u-1',
          'project.create',
          'project',
          'p-1',
          '创建了项目 Alpha',
        ),
      ).resolves.toEqual(created);

      expect(createMock).toHaveBeenCalledWith({
        data: {
          actorId: 'u-1',
          action: 'project.create',
          entityType: 'project',
          entityId: 'p-1',
          summary: '创建了项目 Alpha',
        },
      });
    });

    it('supports null actorId for system events and propagates Prisma errors', async () => {
      createMock.mockResolvedValueOnce({ id: 'a-2', actorId: null });

      await expect(
        service.write(null, 'system.boot', 'system', '', '系统初始化'),
      ).resolves.toEqual({ id: 'a-2', actorId: null });
      expect(createMock).toHaveBeenCalledWith({
        data: {
          actorId: null,
          action: 'system.boot',
          entityType: 'system',
          entityId: '',
          summary: '系统初始化',
        },
      });

      createMock.mockRejectedValueOnce(new Error('insert failed'));
      await expect(service.write('u-1', 'x', 'y', 'z', 'fail')).rejects.toThrow(
        'insert failed',
      );
    });
  });

  describe('list', () => {
    const expectedSelect = {
      id: true,
      action: true,
      entityType: true,
      entityId: true,
      summary: true,
      createdAt: true,
      actor: { select: { id: true, username: true } },
    };

    it('queries audit logs ordered by createdAt desc with expected select', async () => {
      const rows = [{ id: 'log-1', action: 'user.login' }];
      findManyMock.mockResolvedValue(rows);

      await expect(service.list(100)).resolves.toEqual(rows);
      expect(findManyMock).toHaveBeenCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: expectedSelect,
      });
    });

    it('clamps take between 1 and 200', async () => {
      findManyMock.mockResolvedValue([]);

      await service.list(0);
      expect(findManyMock).toHaveBeenLastCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: expectedSelect,
      });

      await service.list(-50);
      expect(findManyMock).toHaveBeenLastCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: expectedSelect,
      });

      await service.list(1);
      expect(findManyMock).toHaveBeenLastCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: expectedSelect,
      });

      await service.list(200);
      expect(findManyMock).toHaveBeenLastCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: expectedSelect,
      });

      await service.list(201);
      expect(findManyMock).toHaveBeenLastCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: expectedSelect,
      });

      await service.list(1000);
      expect(findManyMock).toHaveBeenLastCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: expectedSelect,
      });
    });
  });
});
