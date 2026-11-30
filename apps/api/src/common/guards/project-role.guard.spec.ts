import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProjectRole } from '@prisma/client';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../decorators/current-user.decorator';
import {
  PROJECT_ROLES_KEY,
  ProjectRoleMeta,
  ProjectRoles,
} from '../decorators/project-roles.decorator';
import { ProjectRoleGuard } from './project-role.guard';

interface MemberRow {
  projectRole: ProjectRole;
}

interface RoleLink {
  role: {
    permissions: { permission: { code: string } }[];
  };
}

function getMethod(
  proto: object,
  name: string,
): (...args: unknown[]) => unknown {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as (
    ...args: unknown[]
  ) => unknown;
}

function createContext(
  handler: (...args: unknown[]) => unknown,
  targetClass: object,
  user?: Partial<AuthUser>,
  params: Record<string, string | string[] | undefined> = {},
): ExecutionContext {
  const req = { user, params } as unknown as Request & { user?: AuthUser };
  return {
    getHandler: () => handler,
    getClass: () => targetClass,
    switchToHttp: () => ({
      getRequest: <T = unknown>() => req as unknown as T,
    }),
  } as unknown as ExecutionContext;
}

describe('ProjectRoleGuard', () => {
  let reflector: Reflector;
  let findUniqueMock: jest.Mock<Promise<MemberRow | null>, [unknown]>;
  let findManyMock: jest.Mock<Promise<RoleLink[]>, [unknown]>;
  let guard: ProjectRoleGuard;

  beforeEach(() => {
    reflector = new Reflector();
    findUniqueMock = jest.fn<Promise<MemberRow | null>, [unknown]>();
    findManyMock = jest.fn<Promise<RoleLink[]>, [unknown]>();
    const prismaMock = {
      projectMember: { findUnique: findUniqueMock },
      userRole: { findMany: findManyMock },
    } as unknown as PrismaService;
    guard = new ProjectRoleGuard(reflector, prismaMock);
  });

  it('attaches roles and default viewAllBypass=false via @ProjectRoles', () => {
    class DecoratedController {
      @ProjectRoles(['owner', 'member'])
      write() {}

      @ProjectRoles(['owner'], true)
      read() {}
    }

    const writeMeta = Reflect.getMetadata(
      PROJECT_ROLES_KEY,
      getMethod(DecoratedController.prototype, 'write'),
    ) as ProjectRoleMeta;
    const readMeta = Reflect.getMetadata(
      PROJECT_ROLES_KEY,
      getMethod(DecoratedController.prototype, 'read'),
    ) as ProjectRoleMeta;

    expect(writeMeta).toEqual({
      roles: ['owner', 'member'],
      viewAllBypass: false,
    });
    expect(readMeta).toEqual({ roles: ['owner'], viewAllBypass: true });
  });

  it('allows access when no @ProjectRoles metadata is present', async () => {
    class OpenController {
      index() {}
    }
    const ctx = createContext(
      getMethod(OpenController.prototype, 'index'),
      OpenController,
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when user id is missing', async () => {
    class GuardedController {
      @ProjectRoles(['owner'])
      update() {}
    }
    const ctx = createContext(
      getMethod(GuardedController.prototype, 'update'),
      GuardedController,
      undefined,
      { projectId: 'p-1' },
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when neither projectId nor id param exists', async () => {
    class GuardedController {
      @ProjectRoles(['owner'])
      update() {}
    }
    const ctx = createContext(
      getMethod(GuardedController.prototype, 'update'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      {},
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it('prefers params.projectId, falls back to params.id, and handles string[] params', async () => {
    class GuardedController {
      @ProjectRoles(['member', 'owner'])
      edit() {}
    }
    findUniqueMock.mockResolvedValue({ projectRole: 'member' });

    const ctxWithProjectId = createContext(
      getMethod(GuardedController.prototype, 'edit'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { projectId: 'proj-a', id: 'proj-b' },
    );
    await expect(guard.canActivate(ctxWithProjectId)).resolves.toBe(true);
    expect(findUniqueMock).toHaveBeenCalledWith({
      where: { projectId_userId: { projectId: 'proj-a', userId: 'u-1' } },
      select: { projectRole: true },
    });

    const ctxWithId = createContext(
      getMethod(GuardedController.prototype, 'edit'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { id: ['proj-c', 'proj-d'] },
    );
    await expect(guard.canActivate(ctxWithId)).resolves.toBe(true);
    expect(findUniqueMock).toHaveBeenLastCalledWith({
      where: { projectId_userId: { projectId: 'proj-c', userId: 'u-1' } },
      select: { projectRole: true },
    });

    const ctxWithProjectIdArray = createContext(
      getMethod(GuardedController.prototype, 'edit'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { projectId: ['p-1', 'p-2'] },
    );
    await expect(guard.canActivate(ctxWithProjectIdArray)).resolves.toBe(true);
    expect(findUniqueMock).toHaveBeenLastCalledWith({
      where: { projectId_userId: { projectId: 'p-1', userId: 'u-1' } },
      select: { projectRole: true },
    });
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('does not fall back to params.id when params.projectId is [] or ""', async () => {
    class GuardedController {
      @ProjectRoles(['owner'])
      edit() {}
    }

    const emptyArrayCtx = createContext(
      getMethod(GuardedController.prototype, 'edit'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { projectId: [], id: 'p-1' },
    );
    await expect(guard.canActivate(emptyArrayCtx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );

    const emptyStringCtx = createContext(
      getMethod(GuardedController.prototype, 'edit'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { projectId: '', id: 'p-1' },
    );
    await expect(guard.canActivate(emptyStringCtx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it('rejects even owner when @ProjectRoles([]) is specified with viewAllBypass=false', async () => {
    class EmptyRolesController {
      @ProjectRoles([], false)
      locked() {}
    }
    findUniqueMock.mockResolvedValue({ projectRole: 'owner' });

    const ctx = createContext(
      getMethod(EmptyRolesController.prototype, 'locked'),
      EmptyRolesController,
      { id: 'u-1', username: 'alice' },
      { projectId: 'p-1' },
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('lets method-level @ProjectRoles override class-level @ProjectRoles via Reflector', async () => {
    @ProjectRoles(['owner'])
    class ClassScopedController {
      @ProjectRoles(['viewer'])
      read() {}
    }
    findUniqueMock.mockResolvedValue({ projectRole: 'viewer' });

    const ctx = createContext(
      getMethod(ClassScopedController.prototype, 'read'),
      ClassScopedController,
      { id: 'u-1', username: 'alice' },
      { projectId: 'p-1' },
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('rejects non-member and insufficient member role when viewAllBypass is false', async () => {
    class GuardedController {
      @ProjectRoles(['owner', 'member'], false)
      mutate() {}
    }

    findUniqueMock.mockResolvedValueOnce(null);
    const nonMemberCtx = createContext(
      getMethod(GuardedController.prototype, 'mutate'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { projectId: 'p-1' },
    );
    await expect(guard.canActivate(nonMemberCtx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
    expect(findManyMock).not.toHaveBeenCalled();

    findUniqueMock.mockResolvedValueOnce({ projectRole: 'viewer' });
    const viewerCtx = createContext(
      getMethod(GuardedController.prototype, 'mutate'),
      GuardedController,
      { id: 'u-1', username: 'alice' },
      { projectId: 'p-1' },
    );
    await expect(guard.canActivate(viewerCtx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('allows non-member with project.view_all when viewAllBypass is true', async () => {
    class ReadController {
      @ProjectRoles(['owner', 'member', 'viewer'], true)
      view() {}
    }
    findUniqueMock.mockResolvedValue(null);
    findManyMock.mockResolvedValue([
      {
        role: {
          permissions: [{ permission: { code: 'project.view_all' } }],
        },
      },
    ]);

    const ctx = createContext(
      getMethod(ReadController.prototype, 'view'),
      ReadController,
      { id: 'u-admin', username: 'admin' },
      { id: 'p-1' },
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findManyMock).toHaveBeenCalledWith({
      where: { userId: 'u-admin' },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });
  });

  it('rejects non-member without project.view_all even when viewAllBypass is true', async () => {
    class ReadController {
      @ProjectRoles(['owner'], true)
      view() {}
    }
    findUniqueMock.mockResolvedValue(null);
    findManyMock.mockResolvedValue([
      { role: { permissions: [{ permission: { code: 'user.manage' } }] } },
    ]);

    const ctx = createContext(
      getMethod(ReadController.prototype, 'view'),
      ReadController,
      { id: 'u-2', username: 'bob' },
      { id: 'p-1' },
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('无权访问该项目'),
    );
  });

  it('allows project viewer holding project.view_all when viewAllBypass is true', async () => {
    class ReadController {
      @ProjectRoles(['owner', 'member'], true)
      view() {}
    }
    findUniqueMock.mockResolvedValue({ projectRole: 'viewer' });
    findManyMock.mockResolvedValue([
      {
        role: {
          permissions: [{ permission: { code: 'project.view_all' } }],
        },
      },
    ]);

    const ctx = createContext(
      getMethod(ReadController.prototype, 'view'),
      ReadController,
      { id: 'u-viewer-admin', username: 'auditor' },
      { projectId: 'p-1' },
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findManyMock).toHaveBeenCalledTimes(1);
  });
});
