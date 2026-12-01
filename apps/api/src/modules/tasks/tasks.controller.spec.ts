import {
  BadRequestException,
  ForbiddenException,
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
import { TaskPriority, TaskStatus } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PROJECT_ROLES_KEY } from '../../common/decorators/project-roles.decorator';
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateTaskDto, TransitionTaskDto, UpdateTaskDto } from './dto';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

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

describe('TasksController', () => {
  let controller: TasksController;
  let listMock: jest.Mock<Promise<unknown[]>, [string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateTaskDto, string]>;
  let updateMock: jest.Mock<Promise<unknown>, [string, UpdateTaskDto, string]>;
  let transitionMock: jest.Mock<Promise<unknown>, [string, TaskStatus, string]>;
  let taskFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let memberFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validUserUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string]>();
    createMock = jest.fn<Promise<unknown>, [string, CreateTaskDto, string]>();
    updateMock = jest.fn<Promise<unknown>, [string, UpdateTaskDto, string]>();
    transitionMock = jest.fn<Promise<unknown>, [string, TaskStatus, string]>();
    taskFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    memberFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [TasksController],
      providers: [
        {
          provide: TasksService,
          useValue: {
            list: listMock,
            create: createMock,
            update: updateMock,
            transition: transitionMock,
          },
        },
        {
          provide: PrismaService,
          useValue: {
            task: { findUnique: taskFindUniqueMock },
            projectMember: { findUnique: memberFindUniqueMock },
            userRole: { findMany: jest.fn() },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(TasksController);
  });

  describe('metadata, guards, and project roles', () => {
    it('configures guards, route paths, HTTP methods, and @ProjectRoles', () => {
      expect(Reflect.getMetadata(PATH_METADATA, TasksController)).toBe('/');
      expect(Reflect.getMetadata(GUARDS_METADATA, TasksController)).toEqual([
        AuthGuard('jwt'),
        ProjectRoleGuard,
      ]);

      const listMethod = getMethod(TasksController.prototype, 'list');
      expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe(
        'projects/:projectId/tasks',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(PROJECT_ROLES_KEY, listMethod)).toEqual({
        roles: ['owner', 'member', 'viewer'],
        viewAllBypass: true,
      });

      const createMethod = getMethod(TasksController.prototype, 'create');
      expect(Reflect.getMetadata(PATH_METADATA, createMethod)).toBe(
        'projects/:projectId/tasks',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, createMethod)).toBe(
        RequestMethod.POST,
      );
      expect(Reflect.getMetadata(PROJECT_ROLES_KEY, createMethod)).toEqual({
        roles: ['owner', 'member'],
        viewAllBypass: false,
      });

      const updateMethod = getMethod(TasksController.prototype, 'update');
      expect(Reflect.getMetadata(PATH_METADATA, updateMethod)).toBe(
        'tasks/:id',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, updateMethod)).toBe(
        RequestMethod.PATCH,
      );
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, updateMethod),
      ).toBeUndefined();

      const transitionMethod = getMethod(
        TasksController.prototype,
        'transition',
      );
      expect(Reflect.getMetadata(PATH_METADATA, transitionMethod)).toBe(
        'tasks/:id/transition',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, transitionMethod)).toBe(
        RequestMethod.POST,
      );
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, transitionMethod),
      ).toBeUndefined();

      for (const name of ['list', 'create', 'update', 'transition']) {
        expect(
          Reflect.getMetadata(
            PERMISSIONS_KEY,
            getMethod(TasksController.prototype, name),
          ),
        ).toBeUndefined();
      }
    });
  });

  describe('delegation and assertCanEdit', () => {
    it('delegates list, create, and transition to TasksService', async () => {
      listMock.mockResolvedValue([{ id: 't-1' }]);
      await expect(controller.list(validUuid)).resolves.toEqual([
        { id: 't-1' },
      ]);
      expect(listMock).toHaveBeenCalledWith(validUuid);

      const createDto: CreateTaskDto = { title: 'Task A', priority: 'high' };
      createMock.mockResolvedValue({ id: 't-1' });
      await expect(
        controller.create(validUuid, currentUser, createDto),
      ).resolves.toEqual({ id: 't-1' });
      expect(createMock).toHaveBeenCalledWith(validUuid, createDto, 'u-1');

      transitionMock.mockResolvedValue({ id: validUuid, status: 'doing' });
      await expect(
        controller.transition(validUuid, currentUser, { status: 'doing' }),
      ).resolves.toEqual({ id: validUuid, status: 'doing' });
      expect(transitionMock).toHaveBeenCalledWith(validUuid, 'doing', 'u-1');
    });

    it('allows owner, member, or non-existent task (delegates to service NotFound) in update', async () => {
      const updateDto: UpdateTaskDto = { title: 'Updated' };
      updateMock.mockResolvedValue({ id: validUuid, title: 'Updated' });

      taskFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-1' });
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'owner' });
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).resolves.toEqual({ id: validUuid, title: 'Updated' });

      taskFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-1' });
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'member' });
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).resolves.toEqual({ id: validUuid, title: 'Updated' });

      taskFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).resolves.toEqual({ id: validUuid, title: 'Updated' });

      expect(updateMock).toHaveBeenCalledTimes(3);
      expect(updateMock).toHaveBeenCalledWith(validUuid, updateDto, 'u-1');
    });

    it('throws ForbiddenException in update when caller is viewer or non-member', async () => {
      taskFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-1' });
      memberFindUniqueMock.mockResolvedValueOnce({ projectRole: 'viewer' });
      await expect(
        controller.update(validUuid, currentUser, { title: 'X' }),
      ).rejects.toThrow(
        new ForbiddenException('只有项目负责人或成员可以编辑任务'),
      );

      taskFindUniqueMock.mockResolvedValueOnce({ projectId: 'p-1' });
      memberFindUniqueMock.mockResolvedValueOnce(null);
      await expect(
        controller.update(validUuid, currentUser, { title: 'X' }),
      ).rejects.toThrow(
        new ForbiddenException('只有项目负责人或成员可以编辑任务'),
      );
      expect(updateMock).not.toHaveBeenCalled();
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
        transition: ['id'],
      };
      for (const [handler, paramNames] of Object.entries(paramHandlers)) {
        expectParamParseUUIDPipe(TasksController, handler, paramNames);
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

    it('validates CreateTaskDto', async () => {
      expect(
        await validateBody(pipe, CreateTaskDto, { title: 'A' }),
      ).toBeInstanceOf(CreateTaskDto);

      const full = await validateBody(pipe, CreateTaskDto, {
        title: 'Full task',
        description: 'D'.repeat(5000),
        priority: TaskPriority.urgent,
        startDate: '2026-06-01',
        dueDate: '2026-07-01',
        assigneeId: validUserUuid,
        parentId: validUuid,
        milestoneId: validUuid,
      });
      expect(full).toBeInstanceOf(CreateTaskDto);
      expect(full.startDate).toBeInstanceOf(Date);
      expect(full.dueDate).toBeInstanceOf(Date);

      await expect(
        validateBody(pipe, CreateTaskDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, { title: 'a'.repeat(201) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, {
          title: 'ok',
          description: 'd'.repeat(5001),
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, { title: 'ok', priority: 'p0' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, {
          title: 'ok',
          startDate: 'not-a-date',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, {
          title: 'ok',
          dueDate: 'not-a-date',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, {
          title: 'ok',
          assigneeId: 'bad-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, {
          title: 'ok',
          parentId: 'bad-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, {
          title: 'ok',
          milestoneId: 'bad-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateTaskDto, { title: 'ok', extra: 1 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateTaskDto including nullable dates, assigneeId, and milestoneId', async () => {
      const cleared = await validateBody(pipe, UpdateTaskDto, {
        startDate: null,
        dueDate: null,
        assigneeId: null,
        milestoneId: null,
      });
      expect(cleared).toBeInstanceOf(UpdateTaskDto);
      expect(cleared.startDate).toBeNull();
      expect(cleared.dueDate).toBeNull();
      expect(cleared.assigneeId).toBeNull();
      expect(cleared.milestoneId).toBeNull();

      const partial = await validateBody(pipe, UpdateTaskDto, {
        title: 'Edited',
        priority: 'mid',
        startDate: '2026-08-01',
        dueDate: '2026-09-01',
        assigneeId: validUserUuid,
      });
      expect(partial.startDate).toBeInstanceOf(Date);
      expect(partial.dueDate).toBeInstanceOf(Date);

      await expect(
        validateBody(pipe, UpdateTaskDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateTaskDto, { startDate: 'invalid' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateTaskDto, { dueDate: 'invalid' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateTaskDto, { assigneeId: 'bad' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateTaskDto, { milestoneId: 'bad' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateTaskDto, { status: 'done' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates TransitionTaskDto', async () => {
      for (const status of Object.values(TaskStatus)) {
        expect(
          await validateBody(pipe, TransitionTaskDto, { status }),
        ).toBeInstanceOf(TransitionTaskDto);
      }
      await expect(
        validateBody(pipe, TransitionTaskDto, { status: 'blocked' }),
      ).rejects.toThrow(BadRequestException);
      await expect(validateBody(pipe, TransitionTaskDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, TransitionTaskDto, { status: 'doing', extra: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
