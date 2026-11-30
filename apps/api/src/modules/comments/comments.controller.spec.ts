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
import { CommentsController } from './comments.controller';
import { CommentsService } from './comments.service';
import { CreateCommentDto } from './dto';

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

describe('CommentsController', () => {
  let controller: CommentsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string, string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string, string]>();
    createMock = jest.fn<Promise<unknown>, [string, string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [CommentsController],
      providers: [
        {
          provide: CommentsService,
          useValue: {
            list: listMock,
            create: createMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(CommentsController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt guard, and handler methods', () => {
      expect(Reflect.getMetadata(PATH_METADATA, CommentsController)).toBe(
        'tasks/:id/comments',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, CommentsController)).toEqual([
        AuthGuard('jwt'),
      ]);

      const listMethod = getMethod(CommentsController.prototype, 'list');
      expect(Reflect.getMetadata(PATH_METADATA, listMethod)).toBe('/');
      expect(Reflect.getMetadata(METHOD_METADATA, listMethod)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(PERMISSIONS_KEY, listMethod)).toBeUndefined();
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, listMethod),
      ).toBeUndefined();

      const createMethod = getMethod(CommentsController.prototype, 'create');
      expect(Reflect.getMetadata(PATH_METADATA, createMethod)).toBe('/');
      expect(Reflect.getMetadata(METHOD_METADATA, createMethod)).toBe(
        RequestMethod.POST,
      );
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, createMethod),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, createMethod),
      ).toBeUndefined();
    });
  });

  describe('delegation', () => {
    it('delegates list and create to CommentsService', async () => {
      listMock.mockResolvedValue([{ id: 'c-1', content: 'hi' }]);
      await expect(controller.list(validUuid, currentUser)).resolves.toEqual([
        { id: 'c-1', content: 'hi' },
      ]);
      expect(listMock).toHaveBeenCalledWith(validUuid, 'u-1');

      createMock.mockResolvedValue({ id: 'c-2', content: 'hello' });
      await expect(
        controller.create(validUuid, currentUser, { content: 'hello' }),
      ).resolves.toEqual({ id: 'c-2', content: 'hello' });
      expect(createMock).toHaveBeenCalledWith(validUuid, 'u-1', 'hello');
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects non-UUID :id params and binds ParseUUIDPipe in ROUTE_ARGS_METADATA', async () => {
      for (const handler of ['list', 'create']) {
        expectParamParseUUIDPipe(CommentsController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateCommentDto', async () => {
      expect(
        await validateBody(pipe, CreateCommentDto, { content: 'LGTM @bob' }),
      ).toBeInstanceOf(CreateCommentDto);
      expect(
        await validateBody(pipe, CreateCommentDto, {
          content: 'a'.repeat(2000),
        }),
      ).toBeInstanceOf(CreateCommentDto);
      expect(
        await validateBody(pipe, CreateCommentDto, { content: '   ' }),
      ).toBeInstanceOf(CreateCommentDto);

      await expect(
        validateBody(pipe, CreateCommentDto, { content: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateCommentDto, { content: 'a'.repeat(2001) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateCommentDto, { content: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(validateBody(pipe, CreateCommentDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, CreateCommentDto, { content: 'ok', extra: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
