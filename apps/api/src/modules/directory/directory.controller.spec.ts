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
import { DirectoryController } from './directory.controller';

interface DirectoryUserRow {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  phone: string;
  office: string;
  advisor: string;
  researchInterest: string;
  department: { id: string; name: string } | null;
}

describe('DirectoryController', () => {
  let controller: DirectoryController;
  let findManyMock: jest.Mock<Promise<DirectoryUserRow[]>, [unknown]>;

  beforeEach(async () => {
    findManyMock = jest.fn<Promise<DirectoryUserRow[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [DirectoryController],
      providers: [
        {
          provide: PrismaService,
          useValue: {
            user: { findMany: findManyMock },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(DirectoryController);
  });

  it('has expected route, AuthGuard(jwt) only, and GET / metadata', () => {
    const listMethod = Object.getOwnPropertyDescriptor(
      DirectoryController.prototype,
      'list',
    )?.value as object;
    expect(Reflect.getMetadata(PATH_METADATA, DirectoryController)).toBe(
      'directory',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, DirectoryController)).toEqual([
      AuthGuard('jwt'),
    ]);
    expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe('/');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, listMethod)).toBeUndefined();
  });

  it('queries active users ordered by username asc without passwordHash, status, or roles', async () => {
    const rows: DirectoryUserRow[] = [
      {
        id: 'u-1',
        username: 'alice',
        email: 'alice@example.com',
        studentNo: '20240001',
        phone: '13800000001',
        office: 'A101',
        advisor: 'Prof. Wang',
        researchInterest: 'ML',
        department: { id: 'd-1', name: 'AI组' },
      },
      {
        id: 'u-2',
        username: 'bob',
        email: 'bob@example.com',
        studentNo: null,
        phone: '',
        office: '',
        advisor: '',
        researchInterest: '',
        department: null,
      },
    ];
    findManyMock.mockResolvedValue(rows);

    const result = await controller.list();

    expect(result).toEqual(rows);
    expect(findManyMock).toHaveBeenCalledWith({
      where: { status: 'active' },
      orderBy: { username: 'asc' },
      select: {
        id: true,
        username: true,
        email: true,
        studentNo: true,
        phone: true,
        office: true,
        advisor: true,
        researchInterest: true,
        department: { select: { id: true, name: true } },
      },
    });

    const queryArg = findManyMock.mock.calls[0]?.[0] as {
      select: Record<string, unknown>;
    };
    expect(queryArg.select).not.toHaveProperty('passwordHash');
    expect(queryArg.select).not.toHaveProperty('roles');
    expect(queryArg.select).not.toHaveProperty('status');
  });

  it('returns empty array when no active users exist and propagates Prisma errors', async () => {
    findManyMock.mockResolvedValueOnce([]);
    await expect(controller.list()).resolves.toEqual([]);

    findManyMock.mockRejectedValueOnce(new Error('db unavailable'));
    await expect(controller.list()).rejects.toThrow('db unavailable');
  });
});
