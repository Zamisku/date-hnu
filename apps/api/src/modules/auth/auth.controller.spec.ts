import {
  BadRequestException,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  ChangeUsernameDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
} from './dto';

function getMethod(proto: object, name: string): object {
  return Object.getOwnPropertyDescriptor(proto, name)?.value as object;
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

describe('AuthController', () => {
  let controller: AuthController;
  let loginMock: jest.Mock<Promise<unknown>, [string, string]>;
  let registerMock: jest.Mock<
    Promise<unknown>,
    [string, string, string, string]
  >;
  let changePasswordMock: jest.Mock<Promise<unknown>, [string, string, string]>;
  let changeUsernameMock: jest.Mock<Promise<unknown>, [string, string]>;
  let refreshMock: jest.Mock<Promise<unknown>, [string]>;
  let logoutMock: jest.Mock<Promise<void>, [string]>;
  let meMock: jest.Mock<Promise<unknown>, [string]>;

  beforeEach(async () => {
    loginMock = jest.fn<Promise<unknown>, [string, string]>();
    registerMock = jest.fn<
      Promise<unknown>,
      [string, string, string, string]
    >();
    changePasswordMock = jest.fn<Promise<unknown>, [string, string, string]>();
    changeUsernameMock = jest.fn<Promise<unknown>, [string, string]>();
    refreshMock = jest.fn<Promise<unknown>, [string]>();
    logoutMock = jest.fn<Promise<void>, [string]>();
    meMock = jest.fn<Promise<unknown>, [string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: {
            login: loginMock,
            register: registerMock,
            changePassword: changePasswordMock,
            changeUsername: changeUsernameMock,
            refresh: refreshMock,
            logout: logoutMock,
            me: meMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(AuthController);
  });

  describe('metadata and guards', () => {
    it('configures route path, HTTP codes, and JWT guards properly', () => {
      const controllerPath: unknown = Reflect.getMetadata(
        PATH_METADATA,
        AuthController,
      );
      expect(controllerPath).toBe('auth');

      const JwtGuard = AuthGuard('jwt');

      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'login'),
        ),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'register'),
        ),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'refresh'),
        ),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'logout'),
        ),
      ).toBeUndefined();

      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'changePassword'),
        ),
      ).toEqual([JwtGuard]);
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'changeUsername'),
        ),
      ).toEqual([JwtGuard]);
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          getMethod(AuthController.prototype, 'me'),
        ),
      ).toEqual([JwtGuard]);

      for (const name of [
        'login',
        'register',
        'changePassword',
        'changeUsername',
        'refresh',
        'logout',
      ]) {
        const method = getMethod(AuthController.prototype, name);
        expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(200);
        expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
          RequestMethod.POST,
        );
      }

      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          getMethod(AuthController.prototype, 'me'),
        ),
      ).toBe(RequestMethod.GET);

      const expectedPaths: Record<string, string> = {
        login: 'login',
        register: 'register',
        changePassword: 'change-password',
        changeUsername: 'change-username',
        refresh: 'refresh',
        logout: 'logout',
        me: 'me',
      };
      for (const [methodName, routePath] of Object.entries(expectedPaths)) {
        expect(
          Reflect.getMetadata(
            PATH_METADATA,
            getMethod(AuthController.prototype, methodName),
          ),
        ).toBe(routePath);
      }
    });
  });

  describe('delegation', () => {
    it('delegates login, register, changePassword, changeUsername, refresh, logout, and me', async () => {
      loginMock.mockResolvedValue({ accessToken: 'a1' });
      await expect(
        controller.login({ studentNo: '20240001', password: 'Passw0rd' }),
      ).resolves.toEqual({ accessToken: 'a1' });
      expect(loginMock).toHaveBeenCalledWith('20240001', 'Passw0rd');

      registerMock.mockResolvedValue({ accessToken: 'a2' });
      await expect(
        controller.register({
          username: 'bob',
          email: 'bob@example.com',
          studentNo: '20240002',
          password: 'Passw0rd',
        }),
      ).resolves.toEqual({ accessToken: 'a2' });
      expect(registerMock).toHaveBeenCalledWith(
        'bob',
        'bob@example.com',
        '20240002',
        'Passw0rd',
      );

      changePasswordMock.mockResolvedValue({ ok: true });
      await expect(
        controller.changePassword(
          { id: 'u-1', username: 'alice' },
          { oldPassword: 'Old1', newPassword: 'NewPass2' },
        ),
      ).resolves.toEqual({ ok: true });
      expect(changePasswordMock).toHaveBeenCalledWith(
        'u-1',
        'Old1',
        'NewPass2',
      );

      changeUsernameMock.mockResolvedValue({ accessToken: 'a4' });
      await expect(
        controller.changeUsername(
          { id: 'u-1', username: 'alice' },
          { username: '林毅晨' },
        ),
      ).resolves.toEqual({ accessToken: 'a4' });
      expect(changeUsernameMock).toHaveBeenCalledWith('u-1', '林毅晨');

      refreshMock.mockResolvedValue({ accessToken: 'a3' });
      await expect(
        controller.refresh({ refreshToken: 'rt-1' }),
      ).resolves.toEqual({ accessToken: 'a3' });
      expect(refreshMock).toHaveBeenCalledWith('rt-1');

      logoutMock.mockResolvedValue(undefined);
      await expect(
        controller.logout({ refreshToken: 'rt-1' }),
      ).resolves.toEqual({ ok: true });
      expect(logoutMock).toHaveBeenCalledWith('rt-1');

      meMock.mockResolvedValue({ id: 'u-1', username: 'alice' });
      await expect(
        controller.me({ id: 'u-1', username: 'alice' }),
      ).resolves.toEqual({ id: 'u-1', username: 'alice' });
      expect(meMock).toHaveBeenCalledWith('u-1');
    });
  });

  describe('DTO validation with global ValidationPipe settings', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('validates LoginDto', async () => {
      const dto = await validateBody(pipe, LoginDto, {
        studentNo: 'admin',
        password: 'x',
      });
      expect(dto).toBeInstanceOf(LoginDto);

      await expect(
        validateBody(pipe, LoginDto, { studentNo: '', password: 'x' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, LoginDto, { studentNo: 'admin', password: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, LoginDto, { studentNo: 123, password: 'x' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, LoginDto, {
          studentNo: 'admin',
          password: 'x',
          extra: 'bad',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates RegisterDto rules for username, email, studentNo, and password', async () => {
      const valid = {
        username: 'user_01',
        email: 'user01@example.com',
        studentNo: 'S2024001',
        password: 'Password1',
      };
      expect(await validateBody(pipe, RegisterDto, valid)).toBeInstanceOf(
        RegisterDto,
      );

      await expect(
        validateBody(pipe, RegisterDto, { ...valid, username: 'ab' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, username: 'bad-name' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, email: 'not-an-email' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, studentNo: '123' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, studentNo: '2024-01' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, password: 'onlyletters' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, password: '12345678' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, password: 'Pass1' }),
      ).rejects.toThrow(BadRequestException);

      expect(
        await validateBody(pipe, RegisterDto, { ...valid, username: '林毅晨' }),
      ).toBeInstanceOf(RegisterDto);
      await expect(
        validateBody(pipe, RegisterDto, { ...valid, username: '林林' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RegisterDto, {
          ...valid,
          username: '林'.repeat(33),
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates ChangePasswordDto and RefreshDto', async () => {
      expect(
        await validateBody(pipe, ChangePasswordDto, {
          oldPassword: 'old',
          newPassword: 'Password1',
        }),
      ).toBeInstanceOf(ChangePasswordDto);

      await expect(
        validateBody(pipe, ChangePasswordDto, {
          oldPassword: '',
          newPassword: 'Password1',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, ChangePasswordDto, {
          oldPassword: 'old',
          newPassword: 'weak',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(
        await validateBody(pipe, RefreshDto, { refreshToken: '' }),
      ).toBeInstanceOf(RefreshDto);
      await expect(
        validateBody(pipe, RefreshDto, { refreshToken: 42 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates ChangeUsernameDto, accepting Chinese names', async () => {
      expect(
        await validateBody(pipe, ChangeUsernameDto, { username: '林毅晨' }),
      ).toBeInstanceOf(ChangeUsernameDto);
      expect(
        await validateBody(pipe, ChangeUsernameDto, { username: 'user_01' }),
      ).toBeInstanceOf(ChangeUsernameDto);
      await expect(
        validateBody(pipe, ChangeUsernameDto, { username: 'ab' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, ChangeUsernameDto, { username: 'bad-name' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
