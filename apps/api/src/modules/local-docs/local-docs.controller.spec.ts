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
import { CreateLocalDocDto, UpdateLocalDocDto } from './dto';
import { LocalDocsController } from './local-docs.controller';
import { LocalDocsService } from './local-docs.service';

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

describe('LocalDocsController', () => {
  let controller: LocalDocsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string, string | undefined]>;
  let getMock: jest.Mock<Promise<unknown>, [string, string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateLocalDocDto]>;
  let updateMock: jest.Mock<
    Promise<unknown>,
    [string, string, UpdateLocalDocDto]
  >;
  let removeMock: jest.Mock<Promise<{ ok: boolean }>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const projectUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string, string | undefined]>();
    getMock = jest.fn<Promise<unknown>, [string, string]>();
    createMock = jest.fn<Promise<unknown>, [string, CreateLocalDocDto]>();
    updateMock = jest.fn<
      Promise<unknown>,
      [string, string, UpdateLocalDocDto]
    >();
    removeMock = jest.fn<Promise<{ ok: boolean }>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [LocalDocsController],
      providers: [
        {
          provide: LocalDocsService,
          useValue: {
            list: listMock,
            get: getMock,
            create: createMock,
            update: updateMock,
            remove: removeMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(LocalDocsController);
  });

  describe('metadata and guards', () => {
    it('configures jwt guard, route paths, HTTP methods, and @Query("projectId")', () => {
      expect(Reflect.getMetadata(PATH_METADATA, LocalDocsController)).toBe(
        'local-docs',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, LocalDocsController)).toEqual(
        [AuthGuard('jwt')],
      );

      const expected: Record<string, { path: string; method: RequestMethod }> =
        {
          list: { path: '/', method: RequestMethod.GET },
          get: { path: ':id', method: RequestMethod.GET },
          create: { path: '/', method: RequestMethod.POST },
          update: { path: ':id', method: RequestMethod.PATCH },
          remove: { path: ':id', method: RequestMethod.DELETE },
        };

      for (const [name, meta] of Object.entries(expected)) {
        const target = getMethod(LocalDocsController.prototype, name);
        expect(Reflect.getMetadata(PATH_METADATA, target)).toBe(meta.path);
        expect(Reflect.getMetadata(METHOD_METADATA, target)).toBe(meta.method);
      }

      const listArgs = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        LocalDocsController,
        'list',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      expect(
        Object.entries(listArgs ?? {}).some(
          ([key, entry]) =>
            key.startsWith(`${RouteParamtypes.QUERY}:`) &&
            entry.data === 'projectId',
        ),
      ).toBe(true);
    });
  });

  describe('delegation', () => {
    it('delegates list, get, create, update, and remove to LocalDocsService', async () => {
      listMock.mockResolvedValue([{ id: validUuid }]);
      await expect(controller.list(currentUser, undefined)).resolves.toEqual([
        { id: validUuid },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1', undefined);

      await expect(controller.list(currentUser, projectUuid)).resolves.toEqual([
        { id: validUuid },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1', projectUuid);

      getMock.mockResolvedValue({ id: validUuid, title: 'Spec' });
      await expect(controller.get(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
        title: 'Spec',
      });
      expect(getMock).toHaveBeenCalledWith(validUuid, 'u-1');

      const createDto: CreateLocalDocDto = {
        title: 'Spec',
        content: '# Hello',
        projectId: projectUuid,
      };
      createMock.mockResolvedValue({ id: validUuid, ...createDto });
      await expect(controller.create(currentUser, createDto)).resolves.toEqual({
        id: validUuid,
        ...createDto,
      });
      expect(createMock).toHaveBeenCalledWith('u-1', createDto);

      const updateDto: UpdateLocalDocDto = {
        title: 'Updated Spec',
        content: '## Body',
      };
      updateMock.mockResolvedValue({ id: validUuid, ...updateDto });
      await expect(
        controller.update(validUuid, currentUser, updateDto),
      ).resolves.toEqual({ id: validUuid, ...updateDto });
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

    it('binds ParseUUIDPipe to :id on get, update, and remove', async () => {
      for (const handler of ['get', 'update', 'remove']) {
        expectParamParseUUIDPipe(LocalDocsController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-a-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateLocalDocDto, trims title, and forbids unknown props', async () => {
      const minimal = await validateBody(pipe, CreateLocalDocDto, {
        title: '  Workspace Spec  ',
      });
      expect(minimal).toBeInstanceOf(CreateLocalDocDto);
      expect(minimal.title).toBe('Workspace Spec');

      const withNullProject = await validateBody(pipe, CreateLocalDocDto, {
        title: 'Workspace Null Project',
        content: '  keep indent\n',
        projectId: null,
      });
      expect(withNullProject.projectId).toBeNull();
      expect(withNullProject.content).toBe('  keep indent\n');

      const withProject = await validateBody(pipe, CreateLocalDocDto, {
        title: 'Project Doc',
        content: '# Title',
        projectId: projectUuid,
      });
      expect(withProject.projectId).toBe(projectUuid);

      await expect(
        validateBody(pipe, CreateLocalDocDto, {
          title: '   ',
          content: 'body',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, { content: 'missing-title' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, { title: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, { title: 'A'.repeat(201) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, {
          title: 'Doc',
          content: null,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, {
          title: 'Doc',
          projectId: 'not-a-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, {
          title: 'Doc',
          projectId: '',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateLocalDocDto, {
          title: 'extra-field',
          content: 'body',
          unknownProp: 'nope',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateLocalDocDto and forbids blank title, null fields, and unknown props', async () => {
      const titleOnly = await validateBody(pipe, UpdateLocalDocDto, {
        title: '  Renamed  ',
      });
      expect(titleOnly).toBeInstanceOf(UpdateLocalDocDto);
      expect(titleOnly.title).toBe('Renamed');

      const emptyContent = await validateBody(pipe, UpdateLocalDocDto, {
        content: '',
      });
      expect(emptyContent.content).toBe('');

      const emptyPatch = await validateBody(pipe, UpdateLocalDocDto, {});
      expect(emptyPatch).toBeInstanceOf(UpdateLocalDocDto);

      await expect(
        validateBody(pipe, UpdateLocalDocDto, { title: '   ' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateLocalDocDto, { title: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateLocalDocDto, { title: null }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateLocalDocDto, { content: null }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateLocalDocDto, { projectId: projectUuid }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, UpdateLocalDocDto, {
          title: 'Valid',
          unknownProp: 'nope',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
