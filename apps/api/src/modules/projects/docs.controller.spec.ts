import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PROJECT_ROLES_KEY } from '../../common/decorators/project-roles.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { DocsController } from './docs.controller';

function getMethod(proto: object, name: string): object {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as object;
}

describe('DocsController', () => {
  let controller: DocsController;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let projectFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;

  const user = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    projectFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [DocsController],
      providers: [
        {
          provide: PrismaService,
          useValue: {
            userRole: { findMany: userRoleFindManyMock },
            project: { findMany: projectFindManyMock },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(DocsController);
  });

  describe('metadata and guards', () => {
    it('configures jwt guard, path, and no permissions/projectRoles metadata', () => {
      expect(Reflect.getMetadata(PATH_METADATA, DocsController)).toBe('docs');
      expect(Reflect.getMetadata(GUARDS_METADATA, DocsController)).toEqual([
        AuthGuard('jwt'),
      ]);

      const listMethod = getMethod(DocsController.prototype, 'list');
      expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe('/');
      expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(PERMISSIONS_KEY, listMethod)).toBeUndefined();
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, listMethod),
      ).toBeUndefined();
    });
  });

  describe('list', () => {
    it('returns all projects with non-empty githubRepo when user has project.view_all', async () => {
      userRoleFindManyMock.mockResolvedValue([
        {
          role: {
            permissions: [{ permission: { code: 'project.view_all' } }],
          },
        },
      ]);
      const rows = [
        { id: 'p-1', name: 'Alpha', githubRepo: 'org/alpha' },
        { id: 'p-2', name: 'Beta', githubRepo: 'org/beta' },
      ];
      projectFindManyMock.mockResolvedValue(rows);

      await expect(controller.list(user)).resolves.toEqual(rows);
      expect(projectFindManyMock).toHaveBeenCalledWith({
        where: { githubRepo: { not: '' } },
        select: { id: true, name: true, githubRepo: true },
        orderBy: { name: 'asc' },
      });
    });

    it('restricts to member projects with non-empty githubRepo when user lacks project.view_all', async () => {
      userRoleFindManyMock.mockResolvedValue([
        {
          role: {
            permissions: [{ permission: { code: 'project.create' } }],
          },
        },
      ]);
      projectFindManyMock.mockResolvedValue([]);

      await expect(controller.list(user)).resolves.toEqual([]);
      expect(projectFindManyMock).toHaveBeenCalledWith({
        where: {
          githubRepo: { not: '' },
          members: { some: { userId: 'u-1' } },
        },
        select: { id: true, name: true, githubRepo: true },
        orderBy: { name: 'asc' },
      });
    });

    it('propagates database errors', async () => {
      userRoleFindManyMock.mockRejectedValue(new Error('db failed'));

      await expect(controller.list(user)).rejects.toThrow('db failed');
    });
  });
});
