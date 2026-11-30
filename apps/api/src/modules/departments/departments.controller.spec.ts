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
import { DepartmentsController } from './departments.controller';
import { DepartmentsService } from './departments.service';
import { CreateDepartmentDto } from './dto';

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

describe('DepartmentsController', () => {
  let controller: DepartmentsController;
  let listMock: jest.Mock<Promise<unknown[]>, []>;
  let createMock: jest.Mock<
    Promise<unknown>,
    [string, { name: string; parentId?: string }]
  >;
  let removeMock: jest.Mock<Promise<{ ok: boolean }>, [string]>;

  const validUuid = '22222222-2222-4222-8222-222222222222';

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, []>();
    createMock = jest.fn<
      Promise<unknown>,
      [string, { name: string; parentId?: string }]
    >();
    removeMock = jest.fn<Promise<{ ok: boolean }>, [string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [DepartmentsController],
      providers: [
        {
          provide: DepartmentsService,
          useValue: {
            list: listMock,
            create: createMock,
            remove: removeMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(DepartmentsController);
  });

  it('configures route, guards, and @Permissions metadata properly', () => {
    const getMethod = (name: string) =>
      Object.getOwnPropertyDescriptor(DepartmentsController.prototype, name)
        ?.value as object;

    expect(Reflect.getMetadata(PATH_METADATA, DepartmentsController)).toBe(
      'departments',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, DepartmentsController)).toEqual(
      [AuthGuard('jwt'), PermissionsGuard],
    );

    expect(Reflect.getMetadata(METHOD_METADATA, getMethod('list'))).toBe(
      RequestMethod.GET,
    );
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, getMethod('list')),
    ).toBeUndefined();

    expect(Reflect.getMetadata(METHOD_METADATA, getMethod('create'))).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, getMethod('create'))).toEqual([
      'user.manage',
    ]);

    expect(Reflect.getMetadata(METHOD_METADATA, getMethod('remove'))).toBe(
      RequestMethod.DELETE,
    );
    expect(Reflect.getMetadata(PATH_METADATA, getMethod('remove'))).toBe(':id');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, getMethod('remove'))).toEqual([
      'user.manage',
    ]);
  });

  it('delegates list, create, and remove to DepartmentsService', async () => {
    listMock.mockResolvedValue([{ id: validUuid, name: 'AI组' }]);
    await expect(controller.list()).resolves.toEqual([
      { id: validUuid, name: 'AI组' },
    ]);
    expect(listMock).toHaveBeenCalledTimes(1);

    const dto: CreateDepartmentDto = { name: 'NLP组', parentId: validUuid };
    createMock.mockResolvedValue({
      id: 'd-2',
      name: 'NLP组',
      parentId: validUuid,
    });
    await expect(
      controller.create({ id: 'actor-1', username: 'admin' }, dto),
    ).resolves.toEqual({ id: 'd-2', name: 'NLP组', parentId: validUuid });
    expect(createMock).toHaveBeenCalledWith('actor-1', dto);

    removeMock.mockResolvedValue({ ok: true });
    await expect(controller.remove(validUuid)).resolves.toEqual({ ok: true });
    expect(removeMock).toHaveBeenCalledWith(validUuid);
  });

  describe('CreateDepartmentDto and ParseUUIDPipe validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const uuidPipe = new ParseUUIDPipe();

    it('validates CreateDepartmentDto with global ValidationPipe rules', async () => {
      expect(
        await validateBody(pipe, CreateDepartmentDto, { name: '研发部' }),
      ).toBeInstanceOf(CreateDepartmentDto);

      expect(
        await validateBody(pipe, CreateDepartmentDto, {
          name: '子部门',
          parentId: validUuid,
        }),
      ).toBeInstanceOf(CreateDepartmentDto);

      // CreateDepartmentDto has @MinLength(1) without trimming/@NotBlank, so whitespace-only passes DTO validation
      expect(
        await validateBody(pipe, CreateDepartmentDto, { name: '   ' }),
      ).toBeInstanceOf(CreateDepartmentDto);

      await expect(
        validateBody(pipe, CreateDepartmentDto, { name: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateDepartmentDto, { name: 'a'.repeat(51) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateDepartmentDto, { name: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(validateBody(pipe, CreateDepartmentDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, CreateDepartmentDto, {
          name: '子部门',
          parentId: 'not-a-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateDepartmentDto, {
          name: '研发部',
          extra: 'forbidden',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid UUID in ParseUUIDPipe', async () => {
      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-a-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
