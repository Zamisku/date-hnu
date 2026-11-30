import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { RolesController } from './roles.controller';

interface RoleRow {
  code: string;
  name: string;
  permissions: { permission: { code: string; name: string } }[];
}

describe('RolesController', () => {
  let controller: RolesController;
  let findManyMock: jest.Mock<Promise<RoleRow[]>, [unknown]>;

  beforeEach(async () => {
    findManyMock = jest.fn<Promise<RoleRow[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [RolesController],
      providers: [
        {
          provide: PrismaService,
          useValue: {
            role: { findMany: findManyMock },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(RolesController);
  });

  it('has expected route, AuthGuard(jwt) only, and GET / metadata', () => {
    const listMethod = Object.getOwnPropertyDescriptor(
      RolesController.prototype,
      'list',
    )?.value as object;
    expect(Reflect.getMetadata(PATH_METADATA, RolesController)).toBe('roles');
    expect(Reflect.getMetadata(GUARDS_METADATA, RolesController)).toEqual([
      AuthGuard('jwt'),
    ]);
    expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe('/');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, listMethod)).toBeUndefined();
  });

  it('lists roles ordered by code asc and flattens permissions', async () => {
    findManyMock.mockResolvedValue([
      {
        code: 'admin',
        name: '超级管理员',
        permissions: [
          { permission: { code: 'user.manage', name: '用户管理' } },
          { permission: { code: 'role.manage', name: '角色管理' } },
        ],
      },
      {
        code: 'user',
        name: '普通成员',
        permissions: [],
      },
    ]);

    const result = await controller.list();

    expect(findManyMock).toHaveBeenCalledWith({
      orderBy: { code: 'asc' },
      select: {
        code: true,
        name: true,
        permissions: {
          select: { permission: { select: { code: true, name: true } } },
        },
      },
    });
    expect(result).toEqual([
      {
        code: 'admin',
        name: '超级管理员',
        permissions: [
          { code: 'user.manage', name: '用户管理' },
          { code: 'role.manage', name: '角色管理' },
        ],
      },
      {
        code: 'user',
        name: '普通成员',
        permissions: [],
      },
    ]);
  });

  it('returns empty array when no roles exist and propagates Prisma errors', async () => {
    findManyMock.mockResolvedValueOnce([]);
    await expect(controller.list()).resolves.toEqual([]);

    findManyMock.mockRejectedValueOnce(new Error('db timeout'));
    await expect(controller.list()).rejects.toThrow('db timeout');
  });
});
