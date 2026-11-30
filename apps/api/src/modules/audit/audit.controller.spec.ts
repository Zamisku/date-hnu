import {
  BadRequestException,
  DefaultValuePipe,
  ParseIntPipe,
  RequestMethod,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PROJECT_ROLES_KEY } from '../../common/decorators/project-roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

function getMethod(proto: object, name: string): object {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as object;
}

interface RouteArgMetadataEntry {
  index: number;
  data?: unknown;
  pipes?: unknown[];
}

describe('AuditController', () => {
  let controller: AuditController;
  let listMock: jest.Mock<Promise<unknown[]>, [number]>;

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [number]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [AuditController],
      providers: [
        {
          provide: AuditService,
          useValue: {
            list: listMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(AuditController);
  });

  describe('metadata, guards, and permissions', () => {
    it('configures route prefix, jwt + permissions guards, and audit.view permission', () => {
      expect(Reflect.getMetadata(PATH_METADATA, AuditController)).toBe(
        'audit-logs',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, AuditController)).toEqual([
        AuthGuard('jwt'),
        PermissionsGuard,
      ]);

      const listMethod = getMethod(AuditController.prototype, 'list');
      expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe('/');
      expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(PERMISSIONS_KEY, listMethod)).toEqual([
        'audit.view',
      ]);
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, listMethod),
      ).toBeUndefined();
    });
  });

  describe('pipes', () => {
    it('binds DefaultValuePipe(100) and ParseIntPipe to @Query("take") and validates inputs', async () => {
      const argsMeta = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        AuditController,
        'list',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      expect(argsMeta).toBeDefined();

      const queryEntry = Object.entries(argsMeta ?? {})
        .filter(([key]) => key.startsWith(`${RouteParamtypes.QUERY}:`))
        .map(([, value]) => value)
        .find((item) => item.data === 'take');

      expect(queryEntry).toBeDefined();
      const pipes = queryEntry?.pipes ?? [];
      expect(pipes.some((p) => p instanceof DefaultValuePipe)).toBe(true);
      const defaultPipe = pipes.find(
        (p): p is DefaultValuePipe => p instanceof DefaultValuePipe,
      );
      expect(defaultPipe?.transform(undefined, { type: 'query' })).toBe(100);
      expect(
        pipes.some((p) => p === ParseIntPipe || p instanceof ParseIntPipe),
      ).toBe(true);

      const intPipe = new ParseIntPipe();
      const defaulted: unknown = defaultPipe?.transform(undefined, {
        type: 'query',
        data: 'take',
      });
      await expect(
        intPipe.transform(String(defaulted), { type: 'query', data: 'take' }),
      ).resolves.toBe(100);
      await expect(
        intPipe.transform('25', { type: 'query', data: 'take' }),
      ).resolves.toBe(25);
      await expect(
        intPipe.transform('abc', { type: 'query', data: 'take' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        intPipe.transform('12.5', { type: 'query', data: 'take' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('delegation', () => {
    it('delegates list(take) to AuditService and propagates errors', async () => {
      const rows = [
        {
          id: 'log-1',
          action: 'user.create',
          entityType: 'user',
          entityId: 'u-1',
          summary: '创建用户 alice',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          actor: { id: 'admin-1', username: 'admin' },
        },
      ];
      listMock.mockResolvedValueOnce(rows);
      await expect(controller.list(100)).resolves.toEqual(rows);
      expect(listMock).toHaveBeenCalledWith(100);

      listMock.mockResolvedValueOnce([]);
      await expect(controller.list(25)).resolves.toEqual([]);
      expect(listMock).toHaveBeenCalledWith(25);

      listMock.mockRejectedValueOnce(new Error('db failure'));
      await expect(controller.list(50)).rejects.toThrow('db failure');
    });
  });
});
