import {
  BadRequestException,
  ExecutionContext,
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
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ProjectRole, ProjectStatus } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PROJECT_ROLES_KEY } from '../../common/decorators/project-roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { ProjectRoleGuard } from '../../common/guards/project-role.guard';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AddMemberDto,
  ChangeProjectStatusDto,
  CreateProjectDto,
  UpdateMemberDto,
  UpdateProjectDto,
} from './dto';
import { GithubReadmeService } from './github-readme.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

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

describe('ProjectsController', () => {
  let controller: ProjectsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string, boolean]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateProjectDto]>;
  let ganttMock: jest.Mock<Promise<unknown>, [string]>;
  let getMock: jest.Mock<Promise<unknown>, [string, string]>;
  let updateMock: jest.Mock<Promise<unknown>, [string, UpdateProjectDto]>;
  let changeStatusMock: jest.Mock<
    Promise<unknown>,
    [string, ProjectStatus, string]
  >;
  let addMemberMock: jest.Mock<
    Promise<unknown>,
    [string, string, ProjectRole, string]
  >;
  let updateMemberMock: jest.Mock<
    Promise<unknown>,
    [string, string, ProjectRole, string]
  >;
  let removeMemberMock: jest.Mock<
    Promise<{ ok: boolean }>,
    [string, string, string]
  >;
  let forProjectMock: jest.Mock<Promise<unknown>, [string]>;
  let listDocsMock: jest.Mock<Promise<unknown>, [string]>;
  let readDocMock: jest.Mock<Promise<unknown>, [string, string]>;
  let userRoleFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validUserUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string, boolean]>();
    createMock = jest.fn<Promise<unknown>, [string, CreateProjectDto]>();
    ganttMock = jest.fn<Promise<unknown>, [string]>();
    getMock = jest.fn<Promise<unknown>, [string, string]>();
    updateMock = jest.fn<Promise<unknown>, [string, UpdateProjectDto]>();
    changeStatusMock = jest.fn<
      Promise<unknown>,
      [string, ProjectStatus, string]
    >();
    addMemberMock = jest.fn<
      Promise<unknown>,
      [string, string, ProjectRole, string]
    >();
    updateMemberMock = jest.fn<
      Promise<unknown>,
      [string, string, ProjectRole, string]
    >();
    removeMemberMock = jest.fn<
      Promise<{ ok: boolean }>,
      [string, string, string]
    >();
    forProjectMock = jest.fn<Promise<unknown>, [string]>();
    listDocsMock = jest.fn<Promise<unknown>, [string]>();
    readDocMock = jest.fn<Promise<unknown>, [string, string]>();
    userRoleFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [ProjectsController],
      providers: [
        {
          provide: ProjectsService,
          useValue: {
            list: listMock,
            create: createMock,
            gantt: ganttMock,
            get: getMock,
            update: updateMock,
            changeStatus: changeStatusMock,
            addMember: addMemberMock,
            updateMember: updateMemberMock,
            removeMember: removeMemberMock,
          },
        },
        {
          provide: GithubReadmeService,
          useValue: {
            forProject: forProjectMock,
            listDocs: listDocsMock,
            readDoc: readDocMock,
          },
        },
        {
          provide: PrismaService,
          useValue: {
            userRole: { findMany: userRoleFindManyMock },
            projectMember: { findUnique: jest.fn() },
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(ProjectsController);
  });

  describe('metadata, guards, permissions, and project roles', () => {
    it('configures controller guards, route paths, HTTP methods, @Permissions, and @ProjectRoles', () => {
      expect(Reflect.getMetadata(PATH_METADATA, ProjectsController)).toBe(
        'projects',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, ProjectsController)).toEqual([
        AuthGuard('jwt'),
        PermissionsGuard,
        ProjectRoleGuard,
      ]);

      const expectedRoutes: Record<
        string,
        { path: string; method: RequestMethod }
      > = {
        list: { path: '/', method: RequestMethod.GET },
        create: { path: '/', method: RequestMethod.POST },
        readmeOf: { path: ':id/readme', method: RequestMethod.GET },
        docs: { path: ':id/docs', method: RequestMethod.GET },
        docFile: { path: ':id/docs/file', method: RequestMethod.GET },
        gantt: { path: ':id/gantt', method: RequestMethod.GET },
        get: { path: ':id', method: RequestMethod.GET },
        update: { path: ':id', method: RequestMethod.PATCH },
        changeStatus: { path: ':id/status', method: RequestMethod.POST },
        addMember: { path: ':id/members', method: RequestMethod.POST },
        updateMember: {
          path: ':id/members/:userId',
          method: RequestMethod.PATCH,
        },
        removeMember: {
          path: ':id/members/:userId',
          method: RequestMethod.DELETE,
        },
      };

      for (const [handler, expected] of Object.entries(expectedRoutes)) {
        const target = getMethod(ProjectsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, target)).toBe(expected.path);
        expect(Reflect.getMetadata(METHOD_METADATA, target)).toBe(
          expected.method,
        );
      }

      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(ProjectsController.prototype, 'create'),
        ),
      ).toEqual(['project.create']);

      for (const handler of Object.keys(expectedRoutes)) {
        if (handler !== 'create') {
          expect(
            Reflect.getMetadata(
              PERMISSIONS_KEY,
              getMethod(ProjectsController.prototype, handler),
            ),
          ).toBeUndefined();
        }
      }

      expect(
        Reflect.getMetadata(
          PROJECT_ROLES_KEY,
          getMethod(ProjectsController.prototype, 'list'),
        ),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(
          PROJECT_ROLES_KEY,
          getMethod(ProjectsController.prototype, 'create'),
        ),
      ).toBeUndefined();

      for (const readHandler of [
        'readmeOf',
        'docs',
        'docFile',
        'gantt',
        'get',
      ]) {
        expect(
          Reflect.getMetadata(
            PROJECT_ROLES_KEY,
            getMethod(ProjectsController.prototype, readHandler),
          ),
        ).toEqual({
          roles: ['owner', 'member', 'viewer'],
          viewAllBypass: true,
        });
      }

      for (const writeHandler of [
        'update',
        'changeStatus',
        'addMember',
        'updateMember',
        'removeMember',
      ]) {
        expect(
          Reflect.getMetadata(
            PROJECT_ROLES_KEY,
            getMethod(ProjectsController.prototype, writeHandler),
          ),
        ).toEqual({
          roles: ['owner'],
          viewAllBypass: false,
        });
      }
    });
  });

  describe('delegation and canViewAll', () => {
    it('list computes viewAll from userRole permissions and passes it to ProjectsService.list', async () => {
      userRoleFindManyMock.mockResolvedValueOnce([
        {
          role: {
            permissions: [{ permission: { code: 'project.view_all' } }],
          },
        },
      ]);
      listMock.mockResolvedValueOnce([{ id: 'p-1' }]);

      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: 'p-1' },
      ]);
      expect(userRoleFindManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1' },
        select: {
          role: {
            select: {
              permissions: {
                select: { permission: { select: { code: true } } },
              },
            },
          },
        },
      });
      expect(listMock).toHaveBeenCalledWith('u-1', true);

      userRoleFindManyMock.mockResolvedValueOnce([
        {
          role: {
            permissions: [{ permission: { code: 'project.create' } }],
          },
        },
      ]);
      listMock.mockResolvedValueOnce([]);
      await expect(controller.list(currentUser)).resolves.toEqual([]);
      expect(listMock).toHaveBeenLastCalledWith('u-1', false);

      userRoleFindManyMock.mockResolvedValueOnce([]);
      listMock.mockResolvedValueOnce([]);
      await controller.list(currentUser);
      expect(listMock).toHaveBeenLastCalledWith('u-1', false);
    });

    it('delegates create, readmeOf, docs, docFile, get, update, changeStatus, and member actions', async () => {
      const createDto: CreateProjectDto = {
        name: 'Alpha',
        description: 'Desc',
      };
      createMock.mockResolvedValue({ id: validUuid });
      await expect(controller.create(currentUser, createDto)).resolves.toEqual({
        id: validUuid,
      });
      expect(createMock).toHaveBeenCalledWith('u-1', createDto);

      forProjectMock.mockResolvedValue({
        path: 'README.md',
        html: '<p>hi</p>',
      });
      await expect(controller.readmeOf(validUuid)).resolves.toEqual({
        path: 'README.md',
        html: '<p>hi</p>',
      });
      expect(forProjectMock).toHaveBeenCalledWith(validUuid);

      listDocsMock.mockResolvedValue({ repo: 'org/repo', files: [] });
      await expect(controller.docs(validUuid)).resolves.toEqual({
        repo: 'org/repo',
        files: [],
      });
      expect(listDocsMock).toHaveBeenCalledWith(validUuid);

      readDocMock.mockResolvedValue({ path: 'docs/a.md', html: '<p>a</p>' });
      await expect(controller.docFile(validUuid, undefined)).resolves.toEqual({
        path: 'docs/a.md',
        html: '<p>a</p>',
      });
      expect(readDocMock).toHaveBeenCalledWith(validUuid, '');

      await controller.docFile(validUuid, 'docs/a.md');
      expect(readDocMock).toHaveBeenLastCalledWith(validUuid, 'docs/a.md');

      ganttMock.mockResolvedValue({
        project: { id: validUuid, name: 'Alpha', progress: 0 },
        milestones: [],
        tasks: [],
      });
      await expect(controller.gantt(validUuid)).resolves.toEqual({
        project: { id: validUuid, name: 'Alpha', progress: 0 },
        milestones: [],
        tasks: [],
      });
      expect(ganttMock).toHaveBeenCalledWith(validUuid);

      getMock.mockResolvedValue({ id: validUuid, name: 'Alpha' });
      await expect(controller.get(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
        name: 'Alpha',
      });
      expect(getMock).toHaveBeenCalledWith(validUuid, 'u-1');

      const updateDto: UpdateProjectDto = { name: 'Beta', endDate: null };
      updateMock.mockResolvedValue({ id: validUuid, name: 'Beta' });
      await expect(controller.update(validUuid, updateDto)).resolves.toEqual({
        id: validUuid,
        name: 'Beta',
      });
      expect(updateMock).toHaveBeenCalledWith(validUuid, updateDto);

      changeStatusMock.mockResolvedValue({ id: validUuid, status: 'active' });
      await expect(
        controller.changeStatus(validUuid, currentUser, { status: 'active' }),
      ).resolves.toEqual({ id: validUuid, status: 'active' });
      expect(changeStatusMock).toHaveBeenCalledWith(validUuid, 'active', 'u-1');

      addMemberMock.mockResolvedValue({ projectRole: 'member' });
      await expect(
        controller.addMember(validUuid, currentUser, {
          userId: validUserUuid,
          projectRole: 'member',
        }),
      ).resolves.toEqual({ projectRole: 'member' });
      expect(addMemberMock).toHaveBeenCalledWith(
        validUuid,
        validUserUuid,
        'member',
        'u-1',
      );

      updateMemberMock.mockResolvedValue({ projectRole: 'viewer' });
      await expect(
        controller.updateMember(validUuid, validUserUuid, currentUser, {
          projectRole: 'viewer',
        }),
      ).resolves.toEqual({ projectRole: 'viewer' });
      expect(updateMemberMock).toHaveBeenCalledWith(
        validUuid,
        validUserUuid,
        'viewer',
        'u-1',
      );

      removeMemberMock.mockResolvedValue({ ok: true });
      await expect(
        controller.removeMember(validUuid, validUserUuid, currentUser),
      ).resolves.toEqual({ ok: true });
      expect(removeMemberMock).toHaveBeenCalledWith(
        validUuid,
        validUserUuid,
        'u-1',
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

    it('validates UUID params for :id and :userId and binds ParseUUIDPipe in ROUTE_ARGS_METADATA', async () => {
      const paramHandlers: Record<string, string[]> = {
        readmeOf: ['id'],
        docs: ['id'],
        docFile: ['id'],
        gantt: ['id'],
        get: ['id'],
        update: ['id'],
        changeStatus: ['id'],
        addMember: ['id'],
        updateMember: ['id', 'userId'],
        removeMember: ['id', 'userId'],
      };
      for (const [handler, paramNames] of Object.entries(paramHandlers)) {
        expectParamParseUUIDPipe(ProjectsController, handler, paramNames);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform(validUserUuid, { type: 'param', data: 'userId' }),
      ).resolves.toBe(validUserUuid);
      await expect(
        uuidPipe.transform('bad-id', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        uuidPipe.transform('bad-user-id', { type: 'param', data: 'userId' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateProjectDto', async () => {
      expect(
        await validateBody(pipe, CreateProjectDto, { name: 'Lab Project' }),
      ).toBeInstanceOf(CreateProjectDto);
      expect(
        await validateBody(pipe, CreateProjectDto, {
          name: 'A'.repeat(100),
          description: 'B'.repeat(2000),
        }),
      ).toBeInstanceOf(CreateProjectDto);

      await expect(
        validateBody(pipe, CreateProjectDto, { name: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateProjectDto, { name: 'A'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateProjectDto, {
          name: 'Valid',
          description: 'B'.repeat(2001),
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateProjectDto, { name: 'Valid', extra: 1 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateProjectDto including Date transform, nullable endDate, and githubRepo pattern', async () => {
      const parsed = await validateBody(pipe, UpdateProjectDto, {
        name: 'Updated',
        description: 'New desc',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        githubRepo: 'octocat/Hello-World.1_2',
      });
      expect(parsed).toBeInstanceOf(UpdateProjectDto);
      expect(parsed.startDate).toBeInstanceOf(Date);
      expect(parsed.endDate).toBeInstanceOf(Date);

      const cleared = await validateBody(pipe, UpdateProjectDto, {
        startDate: null,
        endDate: null,
        githubRepo: '',
      });
      expect(cleared.startDate).toBeNull();
      expect(cleared.endDate).toBeNull();
      expect(cleared.githubRepo).toBe('');

      await expect(
        validateBody(pipe, UpdateProjectDto, { name: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProjectDto, { startDate: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProjectDto, { endDate: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProjectDto, {
          githubRepo: 'https://github.com/org/repo',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProjectDto, { githubRepo: 'invalid-repo' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProjectDto, { githubRepo: 'a/b/c' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProjectDto, { status: 'active' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates ChangeProjectStatusDto, AddMemberDto, and UpdateMemberDto', async () => {
      for (const status of Object.values(ProjectStatus)) {
        expect(
          await validateBody(pipe, ChangeProjectStatusDto, { status }),
        ).toBeInstanceOf(ChangeProjectStatusDto);
      }
      await expect(
        validateBody(pipe, ChangeProjectStatusDto, { status: 'unknown' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, ChangeProjectStatusDto, {}),
      ).rejects.toThrow(BadRequestException);

      expect(
        await validateBody(pipe, AddMemberDto, {
          userId: validUserUuid,
          projectRole: 'member',
        }),
      ).toBeInstanceOf(AddMemberDto);
      await expect(
        validateBody(pipe, AddMemberDto, {
          userId: 'not-uuid',
          projectRole: 'member',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, AddMemberDto, {
          userId: validUserUuid,
          projectRole: 'admin',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(
        await validateBody(pipe, UpdateMemberDto, { projectRole: 'owner' }),
      ).toBeInstanceOf(UpdateMemberDto);
      await expect(
        validateBody(pipe, UpdateMemberDto, { projectRole: 'guest' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('ProjectRoleGuard behavior on gantt route', () => {
    it('enforces 403 for non-member on random UUID while allowing viewer and project.view_all', async () => {
      const memberFindUnique = jest.fn();
      const userRoleFindMany = jest.fn();
      const guard = new ProjectRoleGuard(new Reflector(), {
        projectMember: { findUnique: memberFindUnique },
        userRole: { findMany: userRoleFindMany },
      } as unknown as PrismaService);

      const makeCtx = (id: string, userId: string) =>
        ({
          getHandler: () => getMethod(ProjectsController.prototype, 'gantt'),
          getClass: () => ProjectsController,
          switchToHttp: () => ({
            getRequest: () => ({
              params: { id },
              user: { id: userId, username: 'tester' },
            }),
          }),
        }) as unknown as ExecutionContext;

      // Non-member without view_all on random UUID => 403 before 404
      memberFindUnique.mockResolvedValueOnce(null);
      userRoleFindMany.mockResolvedValueOnce([]);
      await expect(
        guard.canActivate(
          makeCtx('99999999-9999-4999-8999-999999999999', 'u-outsider'),
        ),
      ).rejects.toThrow(new ForbiddenException('无权访问该项目'));

      // Project viewer => allowed
      memberFindUnique.mockResolvedValueOnce({ projectRole: 'viewer' });
      await expect(
        guard.canActivate(makeCtx(validUuid, 'u-viewer')),
      ).resolves.toBe(true);

      // Non-member with project.view_all => allowed (reaches service 404 if project missing)
      memberFindUnique.mockResolvedValueOnce(null);
      userRoleFindMany.mockResolvedValueOnce([
        {
          role: {
            permissions: [{ permission: { code: 'project.view_all' } }],
          },
        },
      ]);
      await expect(
        guard.canActivate(
          makeCtx('99999999-9999-4999-8999-999999999999', 'u-teacher'),
        ),
      ).resolves.toBe(true);
    });
  });
});
