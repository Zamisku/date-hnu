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
} from '@nestjs/common/constants';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateUserDto,
  ResetPasswordDto,
  SetRolesDto,
  UpdateProfileDto,
  UpdateUserDto,
} from './dto';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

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

describe('UsersController', () => {
  let controller: UsersController;
  let listMock: jest.Mock<Promise<unknown[]>, []>;
  let pickerMock: jest.Mock<Promise<unknown[]>, [string]>;
  let updateProfileMock: jest.Mock<
    Promise<unknown>,
    [string, UpdateProfileDto]
  >;
  let createMock: jest.Mock<Promise<unknown>, [CreateUserDto]>;
  let updateMock: jest.Mock<Promise<unknown>, [string, string, UpdateUserDto]>;
  let disableMock: jest.Mock<Promise<unknown>, [string, string]>;
  let resetPasswordMock: jest.Mock<Promise<unknown>, [string, string]>;
  let setRolesMock: jest.Mock<Promise<unknown>, [string, string, string[]]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const operator = { id: 'op-1', username: 'admin' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, []>();
    pickerMock = jest.fn<Promise<unknown[]>, [string]>();
    updateProfileMock = jest.fn<Promise<unknown>, [string, UpdateProfileDto]>();
    createMock = jest.fn<Promise<unknown>, [CreateUserDto]>();
    updateMock = jest.fn<Promise<unknown>, [string, string, UpdateUserDto]>();
    disableMock = jest.fn<Promise<unknown>, [string, string]>();
    resetPasswordMock = jest.fn<Promise<unknown>, [string, string]>();
    setRolesMock = jest.fn<Promise<unknown>, [string, string, string[]]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: {
            list: listMock,
            picker: pickerMock,
            updateProfile: updateProfileMock,
            create: createMock,
            update: updateMock,
            disable: disableMock,
            resetPassword: resetPasswordMock,
            setRoles: setRolesMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(UsersController);
  });

  describe('metadata, guards, and permissions', () => {
    it('applies AuthGuard(jwt) and PermissionsGuard at controller level and expected @Permissions per endpoint', () => {
      expect(Reflect.getMetadata(PATH_METADATA, UsersController)).toBe('users');
      expect(Reflect.getMetadata(GUARDS_METADATA, UsersController)).toEqual([
        AuthGuard('jwt'),
        PermissionsGuard,
      ]);

      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'list'),
        ),
      ).toEqual(['user.manage']);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'create'),
        ),
      ).toEqual(['user.manage']);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'update'),
        ),
      ).toEqual(['user.manage']);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'disable'),
        ),
      ).toEqual(['user.manage']);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'resetPassword'),
        ),
      ).toEqual(['user.manage']);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'setRoles'),
        ),
      ).toEqual(['role.manage']);

      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'picker'),
        ),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          getMethod(UsersController.prototype, 'updateMe'),
        ),
      ).toBeUndefined();

      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          getMethod(UsersController.prototype, 'list'),
        ),
      ).toBe(RequestMethod.GET);
      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          getMethod(UsersController.prototype, 'disable'),
        ),
      ).toBe(RequestMethod.DELETE);

      const expectedPaths: Record<string, string> = {
        list: '/',
        picker: 'picker',
        updateMe: 'me',
        create: '/',
        update: ':id',
        disable: ':id',
        resetPassword: ':id/reset-password',
        setRoles: ':id/roles',
      };
      for (const [methodName, routePath] of Object.entries(expectedPaths)) {
        expect(
          Reflect.getMetadata(
            PATH_METADATA,
            getMethod(UsersController.prototype, methodName),
          ),
        ).toBe(routePath);
      }
    });
  });

  describe('delegation', () => {
    it('delegates all 8 controller actions to UsersService', async () => {
      listMock.mockResolvedValue([{ id: 'u-1' }]);
      await expect(controller.list()).resolves.toEqual([{ id: 'u-1' }]);
      expect(listMock).toHaveBeenCalledTimes(1);

      pickerMock.mockResolvedValue([]);
      await controller.picker(undefined);
      expect(pickerMock).toHaveBeenCalledWith('');
      await controller.picker('ali');
      expect(pickerMock).toHaveBeenCalledWith('ali');

      updateProfileMock.mockResolvedValue({ id: 'op-1', phone: '123' });
      await expect(
        controller.updateMe(operator, { phone: '123' }),
      ).resolves.toEqual({ id: 'op-1', phone: '123' });
      expect(updateProfileMock).toHaveBeenCalledWith('op-1', { phone: '123' });

      const createDto: CreateUserDto = {
        username: 'bob',
        email: 'bob@example.com',
        password: 'Password1',
      };
      createMock.mockResolvedValue({ id: 'u-2' });
      await expect(controller.create(createDto)).resolves.toEqual({
        id: 'u-2',
      });
      expect(createMock).toHaveBeenCalledWith(createDto);

      updateMock.mockResolvedValue({ id: validUuid, status: 'disabled' });
      await expect(
        controller.update(validUuid, operator, { status: 'disabled' }),
      ).resolves.toEqual({ id: validUuid, status: 'disabled' });
      expect(updateMock).toHaveBeenCalledWith(validUuid, 'op-1', {
        status: 'disabled',
      });

      disableMock.mockResolvedValue({ id: validUuid, status: 'disabled' });
      await expect(controller.disable(validUuid, operator)).resolves.toEqual({
        id: validUuid,
        status: 'disabled',
      });
      expect(disableMock).toHaveBeenCalledWith(validUuid, 'op-1');

      resetPasswordMock.mockResolvedValue({ ok: true });
      await expect(
        controller.resetPassword(validUuid, { password: 'NewPassword1' }),
      ).resolves.toEqual({ ok: true });
      expect(resetPasswordMock).toHaveBeenCalledWith(validUuid, 'NewPassword1');

      setRolesMock.mockResolvedValue({ id: validUuid, roles: [] });
      await expect(
        controller.setRoles(validUuid, operator, { roleCodes: ['pm'] }),
      ).resolves.toEqual({ id: validUuid, roles: [] });
      expect(setRolesMock).toHaveBeenCalledWith(validUuid, 'op-1', ['pm']);
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects non-UUID :id params with BadRequestException', async () => {
      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-a-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateUserDto', async () => {
      expect(
        await validateBody(pipe, CreateUserDto, {
          username: 'zhang_san',
          email: 'zhangsan@example.com',
          password: 'Password1',
          roleCodes: ['user', 'pm'],
          departmentId: validUuid,
        }),
      ).toBeInstanceOf(CreateUserDto);
      expect(
        await validateBody(pipe, CreateUserDto, {
          username: '林毅晨',
          email: 'zhangsan@example.com',
          password: 'Password1',
        }),
      ).toBeInstanceOf(CreateUserDto);

      await expect(
        validateBody(pipe, CreateUserDto, {
          username: 'ab',
          email: 'zhangsan@example.com',
          password: 'Password1',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateUserDto, {
          username: 'zhang_san',
          email: 'bad-email',
          password: 'Password1',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateUserDto, {
          username: 'zhang_san',
          email: 'zhangsan@example.com',
          password: 'Password1',
          roleCodes: ['user', 'user'],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateUserDto, {
          username: 'zhang_san',
          email: 'zhangsan@example.com',
          password: 'Password1',
          departmentId: 'invalid-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateUserDto, {
          username: 'zhang_san',
          email: 'zhangsan@example.com',
          password: 'Password1',
          unknownField: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateProfileDto length limits', async () => {
      expect(
        await validateBody(pipe, UpdateProfileDto, {
          phone: '13800138000',
          office: 'Room 101',
          advisor: 'Prof. Chen',
          researchInterest: 'Distributed Systems',
        }),
      ).toBeInstanceOf(UpdateProfileDto);

      await expect(
        validateBody(pipe, UpdateProfileDto, { phone: '1'.repeat(21) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProfileDto, { office: 'a'.repeat(51) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProfileDto, { advisor: 'a'.repeat(51) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateProfileDto, {
          researchInterest: 'a'.repeat(201),
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateUserDto including nullable departmentId', async () => {
      expect(
        await validateBody(pipe, UpdateUserDto, {
          email: 'new@example.com',
          status: 'disabled',
          departmentId: null,
        }),
      ).toBeInstanceOf(UpdateUserDto);

      await expect(
        validateBody(pipe, UpdateUserDto, { status: 'deleted' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateUserDto, { departmentId: 'not-uuid' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates ResetPasswordDto and SetRolesDto', async () => {
      expect(
        await validateBody(pipe, ResetPasswordDto, { password: 'Password1' }),
      ).toBeInstanceOf(ResetPasswordDto);
      await expect(
        validateBody(pipe, ResetPasswordDto, { password: 'short' }),
      ).rejects.toThrow(BadRequestException);

      expect(
        await validateBody(pipe, SetRolesDto, { roleCodes: ['pm'] }),
      ).toBeInstanceOf(SetRolesDto);
      // Empty array passes DTO validation (no @ArrayMinSize) and is checked by UsersService
      expect(
        await validateBody(pipe, SetRolesDto, { roleCodes: [] }),
      ).toBeInstanceOf(SetRolesDto);

      await expect(
        validateBody(pipe, SetRolesDto, { roleCodes: ['pm', 'pm'] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, SetRolesDto, { roleCodes: [''] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, SetRolesDto, { roleCodes: ['r'.repeat(33)] }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
