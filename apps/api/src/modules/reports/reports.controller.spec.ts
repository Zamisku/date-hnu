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
import { CreateReportDto } from './dto';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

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

describe('ReportsController', () => {
  let controller: ReportsController;
  let recipientsMock: jest.Mock<Promise<unknown[]>, [string]>;
  let listMock: jest.Mock<Promise<unknown[]>, [string, string]>;
  let getMock: jest.Mock<Promise<unknown>, [string, string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateReportDto]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validRecipientUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    recipientsMock = jest.fn<Promise<unknown[]>, [string]>();
    listMock = jest.fn<Promise<unknown[]>, [string, string]>();
    getMock = jest.fn<Promise<unknown>, [string, string]>();
    createMock = jest.fn<Promise<unknown>, [string, CreateReportDto]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [ReportsController],
      providers: [
        {
          provide: ReportsService,
          useValue: {
            recipients: recipientsMock,
            list: listMock,
            get: getMock,
            create: createMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(ReportsController);
  });

  describe('metadata, guards, and permissions', () => {
    it('configures route prefix, jwt + permissions guards, class-level report.submit permission, and route metadata', () => {
      expect(Reflect.getMetadata(PATH_METADATA, ReportsController)).toBe(
        'reports',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, ReportsController)).toEqual([
        AuthGuard('jwt'),
        PermissionsGuard,
      ]);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController)).toEqual([
        'report.submit',
      ]);
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, ReportsController),
      ).toBeUndefined();

      const expected: Array<[string, string, RequestMethod]> = [
        ['recipients', 'recipients', RequestMethod.GET],
        ['list', '/', RequestMethod.GET],
        ['get', ':id', RequestMethod.GET],
        ['create', '/', RequestMethod.POST],
      ];

      for (const [handler, path, method] of expected) {
        const fn = getMethod(ReportsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toBeUndefined();
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }

      const argsMeta = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        ReportsController,
        'list',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      const scopeEntry = Object.entries(argsMeta ?? {})
        .filter(([key]) => key.startsWith(`${RouteParamtypes.QUERY}:`))
        .map(([, value]) => value)
        .find((item) => item.data === 'scope');
      expect(scopeEntry).toBeDefined();
    });
  });

  describe('delegation', () => {
    it('delegates recipients, list (with default scope), get, and create and propagates errors', async () => {
      recipientsMock.mockResolvedValue([{ id: validRecipientUuid }]);
      await expect(controller.recipients(currentUser)).resolves.toEqual([
        { id: validRecipientUuid },
      ]);
      expect(recipientsMock).toHaveBeenCalledWith('u-1');

      listMock.mockResolvedValueOnce([{ id: validUuid }]);
      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: validUuid },
      ]);
      expect(listMock).toHaveBeenLastCalledWith('u-1', 'mine');

      listMock.mockResolvedValueOnce([]);
      await expect(controller.list(currentUser, 'inbox')).resolves.toEqual([]);
      expect(listMock).toHaveBeenLastCalledWith('u-1', 'inbox');

      getMock.mockResolvedValue({ id: validUuid, title: '第1周周报' });
      await expect(controller.get(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
        title: '第1周周报',
      });
      expect(getMock).toHaveBeenCalledWith(validUuid, 'u-1');

      const dto: CreateReportDto = {
        title: '第2周周报',
        content: '完成实验数据整理',
        recipientId: validRecipientUuid,
      };
      createMock.mockResolvedValue({ id: validUuid, ...dto });
      await expect(controller.create(currentUser, dto)).resolves.toEqual({
        id: validUuid,
        ...dto,
      });
      expect(createMock).toHaveBeenCalledWith('u-1', dto);

      createMock.mockRejectedValueOnce(new BadRequestException('invalid'));
      await expect(controller.create(currentUser, dto)).rejects.toThrow(
        new BadRequestException('invalid'),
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

    it('binds ParseUUIDPipe on get :id param and rejects invalid UUIDs', async () => {
      expectParamParseUUIDPipe(ReportsController, 'get', ['id']);

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('bad-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateReportDto boundaries, date transformation, and rejects invalid payloads', async () => {
      expect(
        await validateBody(pipe, CreateReportDto, {
          title: 'a',
          content: 'b',
          recipientId: validRecipientUuid,
        }),
      ).toBeInstanceOf(CreateReportDto);

      const full = await validateBody(pipe, CreateReportDto, {
        title: 'a'.repeat(100),
        content: 'b'.repeat(5000),
        periodStart: '2026-06-08',
        periodEnd: '2026-06-14T00:00:00.000Z',
        recipientId: validRecipientUuid,
      });
      expect(full).toBeInstanceOf(CreateReportDto);
      expect(full.periodStart).toBeInstanceOf(Date);
      expect(full.periodEnd).toBeInstanceOf(Date);

      expect(
        await validateBody(pipe, CreateReportDto, {
          title: '   ',
          content: '   ',
          periodStart: null,
          recipientId: validRecipientUuid,
        }),
      ).toBeInstanceOf(CreateReportDto);

      await expect(validateBody(pipe, CreateReportDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: '',
          content: 'ok',
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'a'.repeat(101),
          content: 'ok',
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 123,
          content: 'ok',
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: '',
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 'b'.repeat(5001),
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 123,
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 'ok',
          periodStart: 'not-a-date',
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 'ok',
          periodEnd: '',
          recipientId: validRecipientUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 'ok',
          recipientId: 'bad-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 'ok',
          recipientId: 123,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateReportDto, {
          title: 'ok',
          content: 'ok',
          recipientId: validRecipientUuid,
          extra: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
