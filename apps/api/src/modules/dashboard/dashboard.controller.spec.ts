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
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

function getMethod(proto: object, name: string): object {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as object;
}

interface RouteArgMetadataEntry {
  index: number;
  data?: unknown;
  pipes?: unknown[];
}

describe('DashboardController', () => {
  let controller: DashboardController;
  let getMock: jest.Mock<Promise<unknown>, [string]>;
  let tasksMock: jest.Mock<Promise<unknown[]>, [string, string]>;

  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    getMock = jest.fn<Promise<unknown>, [string]>();
    tasksMock = jest.fn<Promise<unknown[]>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [
        {
          provide: DashboardService,
          useValue: {
            get: getMock,
            tasks: tasksMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(DashboardController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt-only guard, and endpoint metadata without permissions', () => {
      expect(Reflect.getMetadata(PATH_METADATA, DashboardController)).toBe(
        'dashboard',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, DashboardController)).toEqual(
        [AuthGuard('jwt')],
      );
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, DashboardController),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, DashboardController),
      ).toBeUndefined();

      const expected: Array<[string, string, RequestMethod]> = [
        ['get', '/', RequestMethod.GET],
        ['tasks', 'tasks', RequestMethod.GET],
      ];

      for (const [handler, path, method] of expected) {
        const fn = getMethod(DashboardController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toBeUndefined();
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }

      const argsMeta = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        DashboardController,
        'tasks',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      const bucketEntry = Object.entries(argsMeta ?? {})
        .filter(([key]) => key.startsWith(`${RouteParamtypes.QUERY}:`))
        .map(([, value]) => value)
        .find((item) => item.data === 'bucket');
      expect(bucketEntry).toBeDefined();
    });
  });

  describe('delegation', () => {
    it('delegates get and tasks (with default bucket) and propagates service errors', async () => {
      const summary = {
        myOpenTasks: 2,
        myOverdueTasks: 1,
        awaitingMyAcceptance: 0,
        unreadAnnouncements: 1,
        pendingApprovals: 0,
        personalOpenTasks: 3,
        unreadMessages: 2,
        unreadReports: 1,
      };
      getMock.mockResolvedValueOnce(summary);
      await expect(controller.get(currentUser)).resolves.toEqual(summary);
      expect(getMock).toHaveBeenCalledWith('u-1');

      const rows = [{ id: 't-1', title: '联调', overdue: false }];
      tasksMock.mockResolvedValueOnce(rows);
      await expect(controller.tasks(currentUser)).resolves.toEqual(rows);
      expect(tasksMock).toHaveBeenLastCalledWith('u-1', 'open');

      tasksMock.mockResolvedValueOnce([]);
      await expect(controller.tasks(currentUser, 'overdue')).resolves.toEqual(
        [],
      );
      expect(tasksMock).toHaveBeenLastCalledWith('u-1', 'overdue');

      tasksMock.mockResolvedValueOnce(rows);
      await expect(
        controller.tasks(currentUser, 'acceptance'),
      ).resolves.toEqual(rows);
      expect(tasksMock).toHaveBeenLastCalledWith('u-1', 'acceptance');

      tasksMock.mockRejectedValueOnce(
        new BadRequestException('bucket 只能是 open、overdue 或 acceptance'),
      );
      await expect(controller.tasks(currentUser, 'invalid')).rejects.toThrow(
        new BadRequestException('bucket 只能是 open、overdue 或 acceptance'),
      );

      getMock.mockRejectedValueOnce(new Error('db down'));
      await expect(controller.get(currentUser)).rejects.toThrow('db down');
    });
  });
});
