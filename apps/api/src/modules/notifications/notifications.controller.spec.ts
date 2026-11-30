import {
  BadRequestException,
  DefaultValuePipe,
  ParseIntPipe,
  ParseUUIDPipe,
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
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

function getMethod(proto: object, name: string): object {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as object;
}

interface RouteArgMetadataEntry {
  index: number;
  data?: unknown;
  pipes?: unknown[];
}

function expectParamParseUUIDPipe(
  controllerClass: object,
  handler: string,
  paramNames: string[],
) {
  const argsMeta = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    controllerClass,
    handler,
  ) as Record<string, RouteArgMetadataEntry> | undefined;
  expect(argsMeta).toBeDefined();
  const paramEntries = Object.entries(argsMeta ?? {})
    .filter(([key]) => key.startsWith(`${RouteParamtypes.PARAM}:`))
    .map(([, value]) => value);

  for (const paramName of paramNames) {
    const entry = paramEntries.find((item) => item.data === paramName);
    expect(entry).toBeDefined();
    expect(
      (entry?.pipes ?? []).some(
        (pipe) => pipe === ParseUUIDPipe || pipe instanceof ParseUUIDPipe,
      ),
    ).toBe(true);
  }
}

describe('NotificationsController', () => {
  let controller: NotificationsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string, number]>;
  let unreadCountMock: jest.Mock<Promise<{ count: number }>, [string]>;
  let markAllReadMock: jest.Mock<Promise<{ ok: boolean }>, [string]>;
  let markReadMock: jest.Mock<Promise<unknown>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string, number]>();
    unreadCountMock = jest.fn<Promise<{ count: number }>, [string]>();
    markAllReadMock = jest.fn<Promise<{ ok: boolean }>, [string]>();
    markReadMock = jest.fn<Promise<unknown>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [
        {
          provide: NotificationsService,
          useValue: {
            list: listMock,
            unreadCount: unreadCountMock,
            markAllRead: markAllReadMock,
            markRead: markReadMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(NotificationsController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt-only guard, and endpoint routes without @Permissions', () => {
      expect(Reflect.getMetadata(PATH_METADATA, NotificationsController)).toBe(
        'notifications',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, NotificationsController),
      ).toEqual([AuthGuard('jwt')]);

      const expected: Array<[string, string, RequestMethod]> = [
        ['list', '/', RequestMethod.GET],
        ['unreadCount', 'unread-count', RequestMethod.GET],
        ['markAllRead', 'read-all', RequestMethod.POST],
        ['markRead', ':id/read', RequestMethod.POST],
      ];

      for (const [handler, path, method] of expected) {
        const fn = getMethod(NotificationsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toBeUndefined();
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }
    });
  });

  describe('pipes', () => {
    it('binds DefaultValuePipe(20) + ParseIntPipe to list take query and ParseUUIDPipe to markRead :id', async () => {
      const argsMeta = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        NotificationsController,
        'list',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      expect(argsMeta).toBeDefined();

      const queryEntry = Object.entries(argsMeta ?? {})
        .filter(([key]) => key.startsWith(`${RouteParamtypes.QUERY}:`))
        .map(([, value]) => value)
        .find((item) => item.data === 'take');

      expect(queryEntry).toBeDefined();
      const pipes = queryEntry?.pipes ?? [];
      const defaultPipe = pipes.find(
        (p): p is DefaultValuePipe => p instanceof DefaultValuePipe,
      );
      expect(defaultPipe).toBeDefined();
      expect(defaultPipe?.transform(undefined, { type: 'query' })).toBe(20);
      expect(
        pipes.some((p) => p === ParseIntPipe || p instanceof ParseIntPipe),
      ).toBe(true);

      const intPipe = new ParseIntPipe();
      await expect(
        intPipe.transform('15', { type: 'query', data: 'take' }),
      ).resolves.toBe(15);
      await expect(
        intPipe.transform('bad', { type: 'query', data: 'take' }),
      ).rejects.toThrow(BadRequestException);

      expectParamParseUUIDPipe(NotificationsController, 'markRead', ['id']);
      const uuidPipe = new ParseUUIDPipe();
      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-a-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('delegation', () => {
    it('delegates all 4 endpoints to NotificationsService with user.id', async () => {
      listMock.mockResolvedValue([{ id: 'n-1' }]);
      await expect(controller.list(currentUser, 20)).resolves.toEqual([
        { id: 'n-1' },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1', 20);

      unreadCountMock.mockResolvedValue({ count: 3 });
      await expect(controller.unreadCount(currentUser)).resolves.toEqual({
        count: 3,
      });
      expect(unreadCountMock).toHaveBeenCalledWith('u-1');

      markAllReadMock.mockResolvedValue({ ok: true });
      await expect(controller.markAllRead(currentUser)).resolves.toEqual({
        ok: true,
      });
      expect(markAllReadMock).toHaveBeenCalledWith('u-1');

      markReadMock.mockResolvedValue({
        id: validUuid,
        readAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      await expect(
        controller.markRead(currentUser, validUuid),
      ).resolves.toEqual({
        id: validUuid,
        readAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      expect(markReadMock).toHaveBeenCalledWith('u-1', validUuid);

      markReadMock.mockRejectedValueOnce(new Error('not found'));
      await expect(controller.markRead(currentUser, validUuid)).rejects.toThrow(
        'not found',
      );
    });
  });
});
