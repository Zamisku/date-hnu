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
import {
  AddConversationMembersDto,
  CreateGroupConversationDto,
  OpenConversationDto,
  SendMessageDto,
} from './dto';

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
  let createGroupMock: jest.Mock<
    Promise<unknown>,
    [string, CreateGroupConversationDto]
  >;
  let messagesMock: jest.Mock<Promise<unknown[]>, [string, string]>;
  let sendMock: jest.Mock<Promise<unknown>, [string, string, string]>;
  let markReadMock: jest.Mock<Promise<{ ok: boolean }>, [string, string]>;
  let addMembersMock: jest.Mock<Promise<unknown>, [string, string, string[]]>;
  let removeMemberMock: jest.Mock<
    Promise<{ ok: boolean }>,
    [string, string, string]
  >;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validPeerUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    listMock = jest.fn<Promise<unknown[]>, [string]>();
    openMock = jest.fn<Promise<unknown>, [string, string]>();
    createGroupMock = jest.fn<
      Promise<unknown>,
      [string, CreateGroupConversationDto]
    >();
    messagesMock = jest.fn<Promise<unknown[]>, [string, string]>();
    sendMock = jest.fn<Promise<unknown>, [string, string, string]>();
    markReadMock = jest.fn<Promise<{ ok: boolean }>, [string, string]>();
    addMembersMock = jest.fn<Promise<unknown>, [string, string, string[]]>();
    removeMemberMock = jest.fn<
      Promise<{ ok: boolean }>,
      [string, string, string]
    >();

    const moduleRef = await Test.createTestingModule({
      controllers: [ConversationsController],
      providers: [
        {
          provide: ConversationsService,
          useValue: {
            list: listMock,
            open: openMock,
            createGroup: createGroupMock,
            messages: messagesMock,
            send: sendMock,
            markRead: markReadMock,
            addMembers: addMembersMock,
            removeMember: removeMemberMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(ConversationsController);
  });

  describe('metadata and guards', () => {
    it('configures route prefix, jwt-only guard, and all endpoint paths/methods', () => {
      expect(Reflect.getMetadata(PATH_METADATA, ConversationsController)).toBe(
        'conversations',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, ConversationsController),
      ).toEqual([AuthGuard('jwt')]);

      const expected: Array<[string, string, RequestMethod]> = [
        ['list', '/', RequestMethod.GET],
        ['open', '/', RequestMethod.POST],
        ['createGroup', 'group', RequestMethod.POST],
        ['messages', ':id/messages', RequestMethod.GET],
        ['send', ':id/messages', RequestMethod.POST],
        ['markRead', ':id/read', RequestMethod.POST],
        ['addMembers', ':id/members', RequestMethod.POST],
        ['removeMember', ':id/members/:userId', RequestMethod.DELETE],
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
    it('delegates all conversation endpoints to ConversationsService', async () => {
      listMock.mockResolvedValue([{ id: validUuid, unreadCount: 1 }]);
      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: validUuid, unreadCount: 1 },
      ]);
      expect(listMock).toHaveBeenCalledWith('u-1');

      openMock.mockResolvedValue({ id: validUuid, unreadCount: 0 });
      await expect(
        controller.open(currentUser, { userId: validPeerUuid }),
      ).resolves.toEqual({ id: validUuid, unreadCount: 0 });
      expect(openMock).toHaveBeenCalledWith('u-1', validPeerUuid);

      const groupDto = { name: '讨论组', memberIds: [validPeerUuid] };
      createGroupMock.mockResolvedValue({ id: validUuid, type: 'group' });
      await expect(
        controller.createGroup(currentUser, groupDto),
      ).resolves.toEqual({ id: validUuid, type: 'group' });
      expect(createGroupMock).toHaveBeenCalledWith('u-1', groupDto);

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

      markReadMock.mockResolvedValue({ ok: true });
      await expect(
        controller.markRead(validUuid, currentUser),
      ).resolves.toEqual({ ok: true });
      expect(markReadMock).toHaveBeenCalledWith(validUuid, 'u-1');

      addMembersMock.mockResolvedValue({ id: validUuid, members: [] });
      await expect(
        controller.addMembers(validUuid, currentUser, {
          userIds: [validPeerUuid],
        }),
      ).resolves.toEqual({ id: validUuid, members: [] });
      expect(addMembersMock).toHaveBeenCalledWith(validUuid, 'u-1', [
        validPeerUuid,
      ]);

      removeMemberMock.mockResolvedValue({ ok: true });
      await expect(
        controller.removeMember(validUuid, validPeerUuid, currentUser),
      ).resolves.toEqual({ ok: true });
      expect(removeMemberMock).toHaveBeenCalledWith(
        validUuid,
        validPeerUuid,
        'u-1',
      );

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

    it('binds ParseUUIDPipe on all :id and :userId params and rejects invalid UUIDs', async () => {
      for (const handler of ['messages', 'send', 'markRead', 'addMembers']) {
        expectParamParseUUIDPipe(ConversationsController, handler, ['id']);
      }
      expectParamParseUUIDPipe(ConversationsController, 'removeMember', [
        'id',
        'userId',
      ]);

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

    it('validates CreateGroupConversationDto (rejects blank name, empty memberIds, and extra props)', async () => {
      const valid = await validateBody(pipe, CreateGroupConversationDto, {
        name: '  项目讨论组  ',
        memberIds: [validPeerUuid],
      });
      expect(valid).toBeInstanceOf(CreateGroupConversationDto);
      expect(valid.name).toBe('项目讨论组');

      await expect(
        validateBody(pipe, CreateGroupConversationDto, {
          name: '   ',
          memberIds: [validPeerUuid],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateGroupConversationDto, {
          name: 'x'.repeat(101),
          memberIds: [validPeerUuid],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateGroupConversationDto, {
          name: 'empty-members',
          memberIds: [],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateGroupConversationDto, {
          name: 'bad-member-id',
          memberIds: ['not-a-uuid'],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateGroupConversationDto, {
          name: 'extra-prop',
          memberIds: [validPeerUuid],
          unexpected: true,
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

    it('validates AddConversationMembersDto', async () => {
      expect(
        await validateBody(pipe, AddConversationMembersDto, {
          userIds: [validPeerUuid],
        }),
      ).toBeInstanceOf(AddConversationMembersDto);

      await expect(
        validateBody(pipe, AddConversationMembersDto, { userIds: [] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, AddConversationMembersDto, {
          userIds: ['not-a-uuid'],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, AddConversationMembersDto, {
          userIds: [validPeerUuid],
          extra: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
