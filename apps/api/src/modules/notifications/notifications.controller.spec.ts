import {
  BadRequestException,
  DefaultValuePipe,
  ParseIntPipe,
  ParseUUIDPipe,
  RequestMethod,
  ValidationPipe,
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
import { SendTestEmailDto, UpdateEmailPreferencesDto } from './dto';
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

async function validateBody<T>(
  pipe: ValidationPipe,
  metatype: new () => T,
  payload: Record<string, unknown>,
): Promise<T> {
  return (await pipe.transform(payload, {
    type: 'body',
    metatype,
  })) as T;
}

describe('NotificationsController', () => {
  let controller: NotificationsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string, number]>;
  let unreadCountMock: jest.Mock<Promise<{ count: number }>, [string]>;
  let getEmailPreferencesMock: jest.Mock<Promise<unknown>, [string]>;
  let updateEmailPreferencesMock: jest.Mock<
    Promise<unknown>,
    [string, UpdateEmailPreferencesDto]
  >;
  let getEmailStatusMock: jest.Mock<unknown, []>;
  let sendTestEmailMock: jest.Mock<Promise<unknown>, [string, string?]>;
  let markAllReadMock: jest.Mock<Promise<{ ok: boolean }>, [string]>;
  let markReadMock: jest.Mock<Promise<unknown>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string, number]>();
    unreadCountMock = jest.fn<Promise<{ count: number }>, [string]>();
    getEmailPreferencesMock = jest.fn<Promise<unknown>, [string]>();
    updateEmailPreferencesMock = jest.fn<
      Promise<unknown>,
      [string, UpdateEmailPreferencesDto]
    >();
    getEmailStatusMock = jest.fn<unknown, []>();
    sendTestEmailMock = jest.fn<Promise<unknown>, [string, string?]>();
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
            getEmailPreferences: getEmailPreferencesMock,
            updateEmailPreferences: updateEmailPreferencesMock,
            getEmailStatus: getEmailStatusMock,
            sendTestEmail: sendTestEmailMock,
            markAllRead: markAllReadMock,
            markRead: markReadMock,
          },
        },
        {
          provide: PrismaService,
          useValue: {
            userRole: { findMany: jest.fn() },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(NotificationsController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt + PermissionsGuard, and user.manage only on email-status and email-test', () => {
      expect(Reflect.getMetadata(PATH_METADATA, NotificationsController)).toBe(
        'notifications',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, NotificationsController),
      ).toEqual([AuthGuard('jwt'), PermissionsGuard]);

      const expected: Array<
        [string, string, RequestMethod, string[] | undefined]
      > = [
        ['list', '/', RequestMethod.GET, undefined],
        ['unreadCount', 'unread-count', RequestMethod.GET, undefined],
        [
          'getEmailPreferences',
          'email-preferences',
          RequestMethod.GET,
          undefined,
        ],
        [
          'updateEmailPreferences',
          'email-preferences',
          RequestMethod.PATCH,
          undefined,
        ],
        ['getEmailStatus', 'email-status', RequestMethod.GET, ['user.manage']],
        ['sendTestEmail', 'email-test', RequestMethod.POST, ['user.manage']],
        ['markAllRead', 'read-all', RequestMethod.POST, undefined],
        ['markRead', ':id/read', RequestMethod.POST, undefined],
      ];

      for (const [handler, path, method, perms] of expected) {
        const fn = getMethod(NotificationsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toEqual(perms);
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }
    });
  });

  describe('pipes and DTO validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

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

    it('validates UpdateEmailPreferencesDto strictly (rejects non-booleans, extra props, and userId)', async () => {
      expect(
        await validateBody(pipe, UpdateEmailPreferencesDto, {
          enabled: true,
          taskAssigned: false,
        }),
      ).toBeInstanceOf(UpdateEmailPreferencesDto);

      await expect(
        validateBody(pipe, UpdateEmailPreferencesDto, { enabled: 'yes' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateEmailPreferencesDto, {
          enabled: true,
          extraFlag: true,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateEmailPreferencesDto, {
          userId: validUuid,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates SendTestEmailDto strictly (accepts empty or valid email, rejects invalid email and extra props)', async () => {
      expect(await validateBody(pipe, SendTestEmailDto, {})).toBeInstanceOf(
        SendTestEmailDto,
      );
      expect(
        await validateBody(pipe, SendTestEmailDto, {
          to: 'smtp-check@e2e.local',
        }),
      ).toBeInstanceOf(SendTestEmailDto);

      await expect(
        validateBody(pipe, SendTestEmailDto, { to: 'not-an-email' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, SendTestEmailDto, {
          to: 'valid@e2e.local',
          subject: 'unexpected-field',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('delegation', () => {
    it('delegates all 8 endpoints to NotificationsService', async () => {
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

      getEmailPreferencesMock.mockResolvedValue({ enabled: true });
      await expect(
        controller.getEmailPreferences(currentUser),
      ).resolves.toEqual({ enabled: true });
      expect(getEmailPreferencesMock).toHaveBeenCalledWith('u-1');

      updateEmailPreferencesMock.mockResolvedValue({ enabled: false });
      await expect(
        controller.updateEmailPreferences(currentUser, { enabled: false }),
      ).resolves.toEqual({ enabled: false });
      expect(updateEmailPreferencesMock).toHaveBeenCalledWith('u-1', {
        enabled: false,
      });

      getEmailStatusMock.mockReturnValue({ configured: false });
      expect(controller.getEmailStatus()).toEqual({ configured: false });

      sendTestEmailMock.mockResolvedValue({
        sent: false,
        skipped: true,
        reason: 'SMTP not configured',
      });
      await expect(
        controller.sendTestEmail(currentUser, { to: 'a@e2e.local' }),
      ).resolves.toEqual({
        sent: false,
        skipped: true,
        reason: 'SMTP not configured',
      });
      expect(sendTestEmailMock).toHaveBeenCalledWith('u-1', 'a@e2e.local');

      await controller.sendTestEmail(currentUser, {});
      expect(sendTestEmailMock).toHaveBeenLastCalledWith('u-1', undefined);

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
