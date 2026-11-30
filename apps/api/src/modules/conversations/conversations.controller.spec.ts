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
import { ConversationsController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { OpenConversationDto, SendMessageDto } from './dto';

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

describe('ConversationsController', () => {
  let controller: ConversationsController;
  let listMock: jest.Mock<Promise<unknown[]>, [string]>;
  let openMock: jest.Mock<Promise<unknown>, [string, string]>;
  let messagesMock: jest.Mock<Promise<unknown[]>, [string, string]>;
  let sendMock: jest.Mock<Promise<unknown>, [string, string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validPeerUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string]>();
    openMock = jest.fn<Promise<unknown>, [string, string]>();
    messagesMock = jest.fn<Promise<unknown[]>, [string, string]>();
    sendMock = jest.fn<Promise<unknown>, [string, string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [ConversationsController],
      providers: [
        {
          provide: ConversationsService,
          useValue: {
            list: listMock,
            open: openMock,
            messages: messagesMock,
            send: sendMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(ConversationsController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt-only guard, and endpoint paths/methods', () => {
      expect(Reflect.getMetadata(PATH_METADATA, ConversationsController)).toBe(
        'conversations',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, ConversationsController),
      ).toEqual([AuthGuard('jwt')]);

      const expected: Array<[string, string, RequestMethod]> = [
        ['list', '/', RequestMethod.GET],
        ['open', '/', RequestMethod.POST],
        ['messages', ':id/messages', RequestMethod.GET],
        ['send', ':id/messages', RequestMethod.POST],
      ];

      for (const [handler, path, method] of expected) {
        const fn = getMethod(ConversationsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toBeUndefined();
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }
    });
  });

  describe('delegation', () => {
    it('delegates list, open, messages, and send to ConversationsService', async () => {
      listMock.mockResolvedValue([{ id: validUuid, unread: 1 }]);
      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: validUuid, unread: 1 },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1');

      openMock.mockResolvedValue({ id: validUuid, unread: 0 });
      await expect(
        controller.open(currentUser, { userId: validPeerUuid }),
      ).resolves.toEqual({ id: validUuid, unread: 0 });
      expect(openMock).toHaveBeenCalledWith('u-1', validPeerUuid);

      messagesMock.mockResolvedValue([{ id: 'm-1', body: 'hi' }]);
      await expect(
        controller.messages(validUuid, currentUser),
      ).resolves.toEqual([{ id: 'm-1', body: 'hi' }]);
      expect(messagesMock).toHaveBeenCalledWith(validUuid, 'u-1');

      sendMock.mockResolvedValue({ id: 'm-2', body: 'hello' });
      await expect(
        controller.send(validUuid, currentUser, { body: 'hello' }),
      ).resolves.toEqual({ id: 'm-2', body: 'hello' });
      expect(sendMock).toHaveBeenCalledWith(validUuid, 'u-1', 'hello');

      sendMock.mockRejectedValueOnce(new Error('forbidden'));
      await expect(
        controller.send(validUuid, currentUser, { body: 'hello' }),
      ).rejects.toThrow('forbidden');
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('binds ParseUUIDPipe on messages and send :id params and rejects invalid UUIDs', async () => {
      for (const handler of ['messages', 'send']) {
        expectParamParseUUIDPipe(ConversationsController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-a-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates OpenConversationDto', async () => {
      expect(
        await validateBody(pipe, OpenConversationDto, {
          userId: validPeerUuid,
        }),
      ).toBeInstanceOf(OpenConversationDto);

      await expect(validateBody(pipe, OpenConversationDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, OpenConversationDto, { userId: 'bad-uuid' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, OpenConversationDto, { userId: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, OpenConversationDto, {
          userId: validPeerUuid,
          extra: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates SendMessageDto boundaries and rejects invalid payloads', async () => {
      expect(
        await validateBody(pipe, SendMessageDto, { body: 'a' }),
      ).toBeInstanceOf(SendMessageDto);
      expect(
        await validateBody(pipe, SendMessageDto, { body: 'a'.repeat(2000) }),
      ).toBeInstanceOf(SendMessageDto);
      expect(
        await validateBody(pipe, SendMessageDto, { body: '   ' }),
      ).toBeInstanceOf(SendMessageDto);

      await expect(validateBody(pipe, SendMessageDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, SendMessageDto, { body: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, SendMessageDto, { body: 'a'.repeat(2001) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, SendMessageDto, { body: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, SendMessageDto, { body: 'hi', extra: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
