import {
  BadRequestException,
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
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsService } from './announcements.service';
import { CreateAnnouncementDto } from './dto';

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

describe('AnnouncementsController', () => {
  let controller: AnnouncementsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string]>;
  let getMock: jest.Mock<Promise<unknown>, [string, string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateAnnouncementDto]>;
  let removeMock: jest.Mock<Promise<{ ok: boolean }>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string]>();
    getMock = jest.fn<Promise<unknown>, [string, string]>();
    createMock = jest.fn<Promise<unknown>, [string, CreateAnnouncementDto]>();
    removeMock = jest.fn<Promise<{ ok: boolean }>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [AnnouncementsController],
      providers: [
        {
          provide: AnnouncementsService,
          useValue: {
            list: listMock,
            get: getMock,
            create: createMock,
            remove: removeMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(AnnouncementsController);
  });

  describe('metadata, guards, and permissions', () => {
    it('configures route prefix, jwt + permissions guards, and announcement.publish on create only', () => {
      expect(Reflect.getMetadata(PATH_METADATA, AnnouncementsController)).toBe(
        'announcements',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, AnnouncementsController),
      ).toEqual([AuthGuard('jwt'), PermissionsGuard]);

      const expected: Array<
        [string, string, RequestMethod, string[] | undefined]
      > = [
        ['list', '/', RequestMethod.GET, undefined],
        ['get', ':id', RequestMethod.GET, undefined],
        ['create', '/', RequestMethod.POST, ['announcement.publish']],
        ['remove', ':id', RequestMethod.DELETE, undefined],
      ];

      for (const [handler, path, method, perms] of expected) {
        const fn = getMethod(AnnouncementsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toEqual(perms);
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }
    });
  });

  describe('delegation', () => {
    it('delegates list, get, create, and remove to AnnouncementsService', async () => {
      listMock.mockResolvedValue([{ id: validUuid, unread: true }]);
      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: validUuid, unread: true },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1');

      getMock.mockResolvedValue({ id: validUuid, unread: false });
      await expect(controller.get(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
        unread: false,
      });
      expect(getMock).toHaveBeenCalledWith(validUuid, 'u-1');

      const dto: CreateAnnouncementDto = {
        title: '放假通知',
        content: '下周一放假',
      };
      createMock.mockResolvedValue({ id: validUuid, ...dto, unread: false });
      await expect(controller.create(currentUser, dto)).resolves.toEqual({
        id: validUuid,
        ...dto,
        unread: false,
      });
      expect(createMock).toHaveBeenCalledWith('u-1', dto);

      removeMock.mockResolvedValue({ ok: true });
      await expect(controller.remove(validUuid, currentUser)).resolves.toEqual({
        ok: true,
      });
      expect(removeMock).toHaveBeenCalledWith(validUuid, 'u-1');

      removeMock.mockRejectedValueOnce(new Error('forbidden'));
      await expect(controller.remove(validUuid, currentUser)).rejects.toThrow(
        'forbidden',
      );
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('binds ParseUUIDPipe on get and remove :id params and rejects invalid UUIDs', async () => {
      for (const handler of ['get', 'remove']) {
        expectParamParseUUIDPipe(AnnouncementsController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('bad-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateAnnouncementDto boundaries and rejects invalid payloads', async () => {
      expect(
        await validateBody(pipe, CreateAnnouncementDto, { title: '系统公告' }),
      ).toBeInstanceOf(CreateAnnouncementDto);
      expect(
        await validateBody(pipe, CreateAnnouncementDto, {
          title: 'a'.repeat(100),
          content: 'b'.repeat(5000),
        }),
      ).toBeInstanceOf(CreateAnnouncementDto);
      expect(
        await validateBody(pipe, CreateAnnouncementDto, {
          title: '   ',
          content: '',
        }),
      ).toBeInstanceOf(CreateAnnouncementDto);

      await expect(
        validateBody(pipe, CreateAnnouncementDto, {}),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateAnnouncementDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateAnnouncementDto, { title: 'a'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateAnnouncementDto, { title: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateAnnouncementDto, {
          title: 'ok',
          content: 'b'.repeat(5001),
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateAnnouncementDto, {
          title: 'ok',
          content: 123,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateAnnouncementDto, {
          title: 'ok',
          extra: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
