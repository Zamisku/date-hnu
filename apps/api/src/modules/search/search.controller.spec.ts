import { BadRequestException, RequestMethod } from '@nestjs/common';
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
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

function getMethod(proto: object, name: string): object {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as object;
}

interface RouteArgMetadataEntry {
  index: number;
  data?: unknown;
  pipes?: unknown[];
}

describe('SearchController', () => {
  let controller: SearchController;
  let searchMock: jest.Mock<Promise<unknown>, [string, string]>;

  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    searchMock = jest.fn<Promise<unknown>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [SearchController],
      providers: [
        {
          provide: SearchService,
          useValue: {
            search: searchMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(SearchController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt-only guard, GET / handler, and @Query("q") binding', () => {
      expect(Reflect.getMetadata(PATH_METADATA, SearchController)).toBe(
        'search',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, SearchController)).toEqual([
        AuthGuard('jwt'),
      ]);

      const searchMethod = getMethod(SearchController.prototype, 'search');
      expect(Reflect.getMetadata(PATH_METADATA, searchMethod)).toBe('/');
      expect(Reflect.getMetadata(METHOD_METADATA, searchMethod)).toBe(
        RequestMethod.GET,
      );
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, searchMethod),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, searchMethod),
      ).toBeUndefined();

      const argsMeta = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        SearchController,
        'search',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      expect(argsMeta).toBeDefined();
      const queryEntry = Object.entries(argsMeta ?? {})
        .filter(([key]) => key.startsWith(`${RouteParamtypes.QUERY}:`))
        .map(([, value]) => value)
        .find((item) => item.data === 'q');
      expect(queryEntry).toBeDefined();
    });
  });

  describe('delegation', () => {
    it('delegates search(user.id, q) and defaults missing q to empty string', async () => {
      const result = {
        users: [],
        projects: [{ id: 'p-1', name: 'Alpha' }],
        tasks: [],
        announcements: [],
        approvals: [],
        reports: [],
        personalTasks: [],
        messages: [],
        documents: [],
      };
      searchMock.mockResolvedValueOnce(result);

      await expect(controller.search(currentUser, 'Alpha')).resolves.toEqual(
        result,
      );
      expect(searchMock).toHaveBeenCalledWith('u-1', 'Alpha');

      searchMock.mockRejectedValueOnce(new BadRequestException('请输入关键词'));
      await expect(controller.search(currentUser, undefined)).rejects.toThrow(
        new BadRequestException('请输入关键词'),
      );
      expect(searchMock).toHaveBeenCalledWith('u-1', '');
    });
  });
});
