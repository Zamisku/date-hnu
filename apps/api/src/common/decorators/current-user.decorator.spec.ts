import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { CurrentUser, type AuthUser } from './current-user.decorator';

interface RouteArgMeta {
  factory: (data: unknown, ctx: ExecutionContext) => AuthUser;
}

describe('CurrentUser decorator', () => {
  it('extracts req.user from HTTP ExecutionContext', () => {
    class TestController {
      handle(@CurrentUser() user: AuthUser) {
        return user;
      }
    }

    const argsMetadata = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      TestController,
      'handle',
    ) as Record<string, RouteArgMeta>;

    const keys = Object.keys(argsMetadata);
    expect(keys).toHaveLength(1);

    const factory = argsMetadata[keys[0]].factory;
    const authUser: AuthUser = { id: 'u-1', username: 'alice' };
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ user: authUser }),
      }),
    } as unknown as ExecutionContext;

    expect(factory(undefined, ctx)).toEqual(authUser);
  });

  it('returns undefined when req.user is absent', () => {
    class TestController {
      handle(@CurrentUser() user: AuthUser) {
        return user;
      }
    }

    const argsMetadata = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      TestController,
      'handle',
    ) as Record<string, RouteArgMeta>;

    const keys = Object.keys(argsMetadata);
    const factory = argsMetadata[keys[0]].factory;
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({}),
      }),
    } as unknown as ExecutionContext;

    expect(factory(undefined, ctx)).toBeUndefined();
  });
});
