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
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateMilestoneDto, UpdateMilestoneDto } from './dto';
import { MilestonesController } from './milestones.controller';
import { MilestonesService } from './milestones.service';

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

describe('MilestonesController', () => {
  let controller: MilestonesController;
  let listMock: jest.Mock<Promise<unknown[]>, [string]>;
  let createMock: jest.Mock<
    Promise<unknown>,
    [string, string, CreateMilestoneDto]
  >;
  let updateMock: jest.Mock<
    Promise<unknown>,
    [string, string, UpdateMilestoneDto]
  >;
  let removeMock: jest.Mock<Promise<{ ok: boolean }>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string]>();
    createMock = jest.fn<
      Promise<unknown>,
      [string, string, CreateMilestoneDto]
    >();
    updateMock = jest.fn<
      Promise<unknown>,
      [string, string, UpdateMilestoneDto]
    >();
    removeMock = jest.fn<Promise<{ ok: boolean }>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [MilestonesController],
      providers: [
        {
          provide: MilestonesService,
          useValue: {
            list: listMock,
            create: createMock,
            update: updateMock,
            remove: removeMock,
          },
        },
        {
          provide: PrismaService,
          useValue: {
            projectMember: { findUnique: jest.fn() },
            userRole: { findMany: jest.fn() },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(MilestonesController);
  });

  describe('metadata, guards, and project roles', () => {
    it('configures guards, route paths, HTTP methods, and @ProjectRoles', () => {
      expect(Reflect.getMetadata(PATH_METADATA, MilestonesController)).toBe(
        '/',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, MilestonesController),
      ).toEqual([AuthGuard('jwt'), ProjectRoleGuard]);

      const listMethod = getMethod(MilestonesController.prototype, 'list');
      expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe(
        'projects/:projectId/milestones',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(PROJECT_ROLES_KEY, listMethod)).toEqual({
        roles: ['owner', 'member', 'viewer'],
        viewAllBypass: true,
      });

      const createMethod = getMethod(MilestonesController.prototype, 'create');
      expect(Reflect.getMetadata(PATH_METADATA, createMethod)).toBe(
        'projects/:projectId/milestones',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, createMethod)).toBe(
        RequestMethod.POST,
      );
      expect(Reflect.getMetadata(PROJECT_ROLES_KEY, createMethod)).toEqual({
        roles: ['owner'],
        viewAllBypass: false,
      });

      const updateMethod = getMethod(MilestonesController.prototype, 'update');
      expect(Reflect.getMetadata(PATH_METADATA, updateMethod)).toBe(
        'milestones/:id',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, updateMethod)).toBe(
        RequestMethod.PATCH,
      );
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, updateMethod),
      ).toBeUndefined();

      const removeMethod = getMethod(MilestonesController.prototype, 'remove');
      expect(Reflect.getMetadata(PATH_METADATA, removeMethod)).toBe(
        'milestones/:id',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, removeMethod)).toBe(
        RequestMethod.DELETE,
      );
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, removeMethod),
      ).toBeUndefined();

      for (const name of ['list', 'create', 'update', 'remove']) {
        expect(
          Reflect.getMetadata(
            PERMISSIONS_KEY,
            getMethod(MilestonesController.prototype, name),
          ),
        ).toBeUndefined();
      }
    });
  });

  describe('delegation', () => {
    it('delegates list, create, update, and remove to MilestonesService', async () => {
      listMock.mockResolvedValue([{ id: 'm-1' }]);
      await expect(controller.list(validUuid)).resolves.toEqual([
        { id: 'm-1' },
      ]);
      expect(listMock).toHaveBeenCalledWith(validUuid);

      const createDto: CreateMilestoneDto = {
        name: 'M1',
        dueDate: new Date('2026-06-01T00:00:00.000Z'),
      };
      createMock.mockResolvedValue({ id: 'm-1' });
      await expect(
        controller.create(validUuid, currentUser, createDto),
      ).resolves.toEqual({ id: 'm-1' });
      expect(createMock).toHaveBeenCalledWith(validUuid, 'u-1', createDto);

      const updateDto: UpdateMilestoneDto = { name: 'M1-rev', dueDate: null };
      updateMock.mockResolvedValue({ id: validUuid, name: 'M1-rev' });
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).resolves.toEqual({ id: validUuid, name: 'M1-rev' });
      expect(updateMock).toHaveBeenCalledWith(validUuid, 'u-1', updateDto);

      removeMock.mockResolvedValue({ ok: true });
      await expect(controller.remove(validUuid, currentUser)).resolves.toEqual({
        ok: true,
      });
      expect(removeMock).toHaveBeenCalledWith(validUuid, 'u-1');
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects non-UUID :projectId and :id params and binds ParseUUIDPipe in ROUTE_ARGS_METADATA', async () => {
      const paramHandlers: Record<string, string[]> = {
        list: ['projectId'],
        create: ['projectId'],
        update: ['id'],
        remove: ['id'],
      };
      for (const [handler, paramNames] of Object.entries(paramHandlers)) {
        expectParamParseUUIDPipe(MilestonesController, handler, paramNames);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'projectId' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('bad', { type: 'param', data: 'projectId' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        uuidPipe.transform('bad', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateMilestoneDto', async () => {
      const valid = await validateBody(pipe, CreateMilestoneDto, {
        name: 'Alpha Release',
        startDate: '2026-04-01',
        dueDate: '2026-05-01',
      });
      expect(valid).toBeInstanceOf(CreateMilestoneDto);
      expect(valid.startDate).toBeInstanceOf(Date);
      expect(valid.dueDate).toBeInstanceOf(Date);

      expect(
        await validateBody(pipe, CreateMilestoneDto, { name: 'Minimal' }),
      ).toBeInstanceOf(CreateMilestoneDto);

      await expect(
        validateBody(pipe, CreateMilestoneDto, { name: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateMilestoneDto, { name: 'a'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateMilestoneDto, {
          name: 'Valid',
          startDate: 'not-a-date',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateMilestoneDto, {
          name: 'Valid',
          dueDate: 'bad-date',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateMilestoneDto, { name: 'Valid', extra: true }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateMilestoneDto including nullable startDate and dueDate', async () => {
      const cleared = await validateBody(pipe, UpdateMilestoneDto, {
        name: 'Renamed',
        startDate: null,
        dueDate: null,
      });
      expect(cleared).toBeInstanceOf(UpdateMilestoneDto);
      expect(cleared.startDate).toBeNull();
      expect(cleared.dueDate).toBeNull();

      const updated = await validateBody(pipe, UpdateMilestoneDto, {
        startDate: '2026-07-01',
        dueDate: '2026-08-01',
      });
      expect(updated.startDate).toBeInstanceOf(Date);
      expect(updated.dueDate).toBeInstanceOf(Date);

      await expect(
        validateBody(pipe, UpdateMilestoneDto, { name: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateMilestoneDto, { name: 'a'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateMilestoneDto, { startDate: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateMilestoneDto, { dueDate: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateMilestoneDto, { sortOrder: 1 }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
