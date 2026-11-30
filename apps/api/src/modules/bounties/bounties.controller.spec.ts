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
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { BountiesController } from './bounties.controller';
import { BountiesService } from './bounties.service';
import { CreateBountyDto } from './dto';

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

describe('BountiesController', () => {
  let controller: BountiesController;
  let listMock: jest.Mock<Promise<unknown[]>, []>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateBountyDto]>;
  let claimMock: jest.Mock<Promise<{ projectId: string }>, [string, string]>;
  let closeMock: jest.Mock<Promise<unknown>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, []>();
    createMock = jest.fn<Promise<unknown>, [string, CreateBountyDto]>();
    claimMock = jest.fn<Promise<{ projectId: string }>, [string, string]>();
    closeMock = jest.fn<Promise<unknown>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [BountiesController],
      providers: [
        {
          provide: BountiesService,
          useValue: {
            list: listMock,
            create: createMock,
            claim: claimMock,
            close: closeMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(BountiesController);
  });

  describe('metadata, guards, and permissions', () => {
    it('configures jwt + PermissionsGuard and expected route metadata', () => {
      expect(Reflect.getMetadata(PATH_METADATA, BountiesController)).toBe(
        'bounties',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, BountiesController)).toEqual([
        AuthGuard('jwt'),
        PermissionsGuard,
      ]);

      const expected: Record<string, { path: string; method: RequestMethod }> =
        {
          list: { path: '/', method: RequestMethod.GET },
          create: { path: '/', method: RequestMethod.POST },
          claim: { path: ':id/claim', method: RequestMethod.POST },
          close: { path: ':id/close', method: RequestMethod.POST },
        };

      for (const [name, meta] of Object.entries(expected)) {
        const target = getMethod(BountiesController.prototype, name);
        expect(Reflect.getMetadata(PATH_METADATA, target)).toBe(meta.path);
        expect(Reflect.getMetadata(METHOD_METADATA, target)).toBe(meta.method);
      }

      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(BountiesController.prototype, 'create'),
        ),
      ).toEqual(['project.view_all']);

      for (const name of ['list', 'claim', 'close']) {
        expect(
          Reflect.getMetadata(
            PERMISSIONS_KEY,
            getMethod(BountiesController.prototype, name),
          ),
        ).toBeUndefined();
      }
    });
  });

  describe('delegation', () => {
    it('delegates list, create, claim, and close to BountiesService', async () => {
      listMock.mockResolvedValue([{ id: 'b-1' }]);
      await expect(controller.list()).resolves.toEqual([{ id: 'b-1' }]);
      expect(listMock).toHaveBeenCalledTimes(1);

      const dto: CreateBountyDto = {
        title: 'Build CLI',
        description: 'Need CLI tool',
      };
      createMock.mockResolvedValue({ id: 'b-1' });
      await expect(controller.create(currentUser, dto)).resolves.toEqual({
        id: 'b-1',
      });
      expect(createMock).toHaveBeenCalledWith('u-1', dto);

      claimMock.mockResolvedValue({ projectId: 'p-1' });
      await expect(controller.claim(validUuid, currentUser)).resolves.toEqual({
        projectId: 'p-1',
      });
      expect(claimMock).toHaveBeenCalledWith(validUuid, 'u-1');

      closeMock.mockResolvedValue({ id: validUuid, status: 'closed' });
      await expect(controller.close(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
        status: 'closed',
      });
      expect(closeMock).toHaveBeenCalledWith(validUuid, 'u-1');
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects non-UUID :id params and binds ParseUUIDPipe in ROUTE_ARGS_METADATA', async () => {
      for (const handler of ['claim', 'close']) {
        expectParamParseUUIDPipe(BountiesController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateBountyDto and forbids extra fields like reward', async () => {
      expect(
        await validateBody(pipe, CreateBountyDto, { title: 'Minimal' }),
      ).toBeInstanceOf(CreateBountyDto);

      const full = await validateBody(pipe, CreateBountyDto, {
        title: 'A'.repeat(100),
        description: 'B'.repeat(5000),
        deadline: '2026-12-01',
      });
      expect(full).toBeInstanceOf(CreateBountyDto);
      expect(full.deadline).toBeInstanceOf(Date);

      await expect(
        validateBody(pipe, CreateBountyDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateBountyDto, { title: 'A'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateBountyDto, {
          title: 'Valid',
          description: 'B'.repeat(5001),
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateBountyDto, {
          title: 'Valid',
          deadline: 'not-a-date',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateBountyDto, {
          title: 'Valid',
          reward: '1000',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
