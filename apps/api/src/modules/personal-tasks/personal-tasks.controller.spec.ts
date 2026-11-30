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
import { PersonalTaskStatus } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PROJECT_ROLES_KEY } from '../../common/decorators/project-roles.decorator';
import { CreatePersonalTaskDto, UpdatePersonalTaskDto } from './dto';
import { PersonalTasksController } from './personal-tasks.controller';
import { PersonalTasksService } from './personal-tasks.service';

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

describe('PersonalTasksController', () => {
  let controller: PersonalTasksController;
  let listMock: jest.Mock<Promise<unknown[]>, [string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreatePersonalTaskDto]>;
  let updateMock: jest.Mock<
    Promise<unknown>,
    [string, string, UpdatePersonalTaskDto]
  >;
  let removeMock: jest.Mock<Promise<{ ok: boolean }>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string]>();
    createMock = jest.fn<Promise<unknown>, [string, CreatePersonalTaskDto]>();
    updateMock = jest.fn<
      Promise<unknown>,
      [string, string, UpdatePersonalTaskDto]
    >();
    removeMock = jest.fn<Promise<{ ok: boolean }>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [PersonalTasksController],
      providers: [
        {
          provide: PersonalTasksService,
          useValue: {
            list: listMock,
            create: createMock,
            update: updateMock,
            remove: removeMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(PersonalTasksController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt-only guard, and endpoint paths/methods without permissions metadata', () => {
      expect(Reflect.getMetadata(PATH_METADATA, PersonalTasksController)).toBe(
        'personal-tasks',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, PersonalTasksController),
      ).toEqual([AuthGuard('jwt')]);
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, PersonalTasksController),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, PersonalTasksController),
      ).toBeUndefined();

      const expected: Array<[string, string, RequestMethod]> = [
        ['list', '/', RequestMethod.GET],
        ['create', '/', RequestMethod.POST],
        ['update', ':id', RequestMethod.PATCH],
        ['remove', ':id', RequestMethod.DELETE],
      ];

      for (const [handler, path, method] of expected) {
        const fn = getMethod(PersonalTasksController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toBeUndefined();
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }
    });
  });

  describe('delegation', () => {
    it('delegates list, create, update, and remove to PersonalTasksService and propagates errors', async () => {
      listMock.mockResolvedValue([{ id: validUuid, title: '读论文' }]);
      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: validUuid, title: '读论文' },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1');

      const createDto: CreatePersonalTaskDto = {
        title: '整理笔记',
        description: '第三章',
        status: PersonalTaskStatus.todo,
      };
      createMock.mockResolvedValue({ id: validUuid, ...createDto });
      await expect(controller.create(currentUser, createDto)).resolves.toEqual({
        id: validUuid,
        ...createDto,
      });
      expect(createMock).toHaveBeenCalledWith('u-1', createDto);

      const updateDto: UpdatePersonalTaskDto = {
        status: PersonalTaskStatus.done,
        dueDate: null,
      };
      updateMock.mockResolvedValue({ id: validUuid, status: 'done' });
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).resolves.toEqual({ id: validUuid, status: 'done' });
      expect(updateMock).toHaveBeenCalledWith(validUuid, 'u-1', updateDto);

      removeMock.mockResolvedValue({ ok: true });
      await expect(controller.remove(validUuid, currentUser)).resolves.toEqual({
        ok: true,
      });
      expect(removeMock).toHaveBeenCalledWith(validUuid, 'u-1');

      updateMock.mockRejectedValueOnce(new Error('not found'));
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).rejects.toThrow('not found');
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('binds ParseUUIDPipe on update and remove :id params and rejects invalid UUIDs', async () => {
      for (const handler of ['update', 'remove']) {
        expectParamParseUUIDPipe(PersonalTasksController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('bad-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreatePersonalTaskDto boundaries and rejects invalid payloads', async () => {
      expect(
        await validateBody(pipe, CreatePersonalTaskDto, { title: 'a' }),
      ).toBeInstanceOf(CreatePersonalTaskDto);
      expect(
        await validateBody(pipe, CreatePersonalTaskDto, { title: '   ' }),
      ).toBeInstanceOf(CreatePersonalTaskDto);

      const full = await validateBody(pipe, CreatePersonalTaskDto, {
        title: 'a'.repeat(100),
        description: 'b'.repeat(2000),
        status: PersonalTaskStatus.doing,
        dueDate: '2026-06-20',
      });
      expect(full).toBeInstanceOf(CreatePersonalTaskDto);
      expect(full.dueDate).toBeInstanceOf(Date);

      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {}),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, { title: 'a'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, { title: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {
          title: 'ok',
          description: 'b'.repeat(2001),
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {
          title: 'ok',
          description: 123,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {
          title: 'ok',
          status: 'closed',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {
          title: 'ok',
          dueDate: 'not-a-date',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {
          title: 'ok',
          dueDate: '',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreatePersonalTaskDto, {
          title: 'ok',
          extra: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdatePersonalTaskDto including explicit dueDate: null clearing', async () => {
      expect(
        await validateBody(pipe, UpdatePersonalTaskDto, {}),
      ).toBeInstanceOf(UpdatePersonalTaskDto);

      const cleared = await validateBody(pipe, UpdatePersonalTaskDto, {
        dueDate: null,
      });
      expect(cleared).toBeInstanceOf(UpdatePersonalTaskDto);
      expect(cleared.dueDate).toBeNull();

      const updated = await validateBody(pipe, UpdatePersonalTaskDto, {
        title: 'a'.repeat(100),
        description: '',
        status: PersonalTaskStatus.done,
        dueDate: '2026-06-30T00:00:00.000Z',
      });
      expect(updated).toBeInstanceOf(UpdatePersonalTaskDto);
      expect(updated.dueDate).toBeInstanceOf(Date);

      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { title: 'a'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { title: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, {
          description: 'b'.repeat(2001),
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { status: 'review' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { dueDate: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { dueDate: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdatePersonalTaskDto, { extra: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
