import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../decorators/current-user.decorator';
import {
  PERMISSIONS_KEY,
  Permissions,
} from '../decorators/permissions.decorator';
import { PermissionsGuard } from './permissions.guard';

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
): ExecutionContext {
  const req = { user } as unknown as Request & { user?: AuthUser };
  return {
    getHandler: () => handler,
    getClass: () => targetClass,
    switchToHttp: () => ({
      getRequest: <T = unknown>() => req as unknown as T,
    }),
  } as unknown as ExecutionContext;
}

describe('PermissionsGuard', () => {
  let reflector: Reflector;
  let findManyMock: jest.Mock<Promise<RoleLink[]>, [unknown]>;
  let guard: PermissionsGuard;

  beforeEach(() => {
    reflector = new Reflector();
    findManyMock = jest.fn<Promise<RoleLink[]>, [unknown]>();
    const prismaMock = {
      userRole: { findMany: findManyMock },
    } as unknown as PrismaService;
    guard = new PermissionsGuard(reflector, prismaMock);
  });

  it('attaches permission codes via @Permissions decorator metadata', () => {
    class DecoratedController {
      @Permissions('user.manage', 'role.manage')
      action() {}
    }
    const metadata: unknown = Reflect.getMetadata(
      PERMISSIONS_KEY,
      getMethod(DecoratedController.prototype, 'action'),
    );
    expect(metadata).toEqual(['user.manage', 'role.manage']);
  });

  it('allows access without querying Prisma when no @Permissions metadata exists', async () => {
    class PlainController {
      open() {}
    }
    const ctx = createContext(
      getMethod(PlainController.prototype, 'open'),
      PlainController,
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('allows access without querying Prisma when @Permissions() is empty', async () => {
    class EmptyPermController {
      @Permissions()
      open() {}
    }
    const ctx = createContext(
      getMethod(EmptyPermController.prototype, 'open'),
      EmptyPermController,
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when req.user is missing', async () => {
    class ProtectedController {
      @Permissions('user.manage')
      manage() {}
    }
    const ctx = createContext(
      getMethod(ProtectedController.prototype, 'manage'),
      ProtectedController,
      undefined,
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('无权访问'),
    );
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when req.user.id is missing', async () => {
    class ProtectedController {
      @Permissions('user.manage')
      manage() {}
    }
    const ctx = createContext(
      getMethod(ProtectedController.prototype, 'manage'),
      ProtectedController,
      { username: 'alice' },
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('无权访问'),
    );
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('allows access when user holds required permission across roles', async () => {
    class MultiPermController {
      @Permissions('user.manage', 'role.manage')
      manage() {}
    }
    findManyMock.mockResolvedValue([
      { role: { permissions: [{ permission: { code: 'user.manage' } }] } },
      {
        role: {
          permissions: [
            { permission: { code: 'role.manage' } },
            { permission: { code: 'audit.view' } },
          ],
        },
      },
    ]);

    const ctx = createContext(
      getMethod(MultiPermController.prototype, 'manage'),
      MultiPermController,
      { id: 'u-1', username: 'admin' },
    );

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findManyMock).toHaveBeenCalledWith({
      where: { userId: 'u-1' },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });
  });

  it('throws ForbiddenException listing only missing permissions', async () => {
    class StrictController {
      @Permissions('user.manage', 'role.manage', 'audit.view')
      action() {}
    }
    findManyMock.mockResolvedValue([
      { role: { permissions: [{ permission: { code: 'user.manage' } }] } },
    ]);

    const ctx = createContext(
      getMethod(StrictController.prototype, 'action'),
      StrictController,
      { id: 'u-2', username: 'bob' },
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('缺少权限：role.manage, audit.view'),
    );
  });

  it('throws ForbiddenException when user has no roles', async () => {
    class StrictController {
      @Permissions('user.manage')
      action() {}
    }
    findManyMock.mockResolvedValue([]);

    const ctx = createContext(
      getMethod(StrictController.prototype, 'action'),
      StrictController,
      { id: 'u-3', username: 'carol' },
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(
      new ForbiddenException('缺少权限：user.manage'),
    );
  });

  it('lets method-level @Permissions override class-level @Permissions', async () => {
    @Permissions('admin.only')
    class ClassScopedController {
      @Permissions('user.view')
      read() {}
    }
    findManyMock.mockResolvedValue([
      { role: { permissions: [{ permission: { code: 'user.view' } }] } },
    ]);

    const ctx = createContext(
      getMethod(ClassScopedController.prototype, 'read'),
      ClassScopedController,
      { id: 'u-4', username: 'dave' },
    );

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });
});
