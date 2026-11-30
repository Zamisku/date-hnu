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
import { ApprovalType } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { PROJECT_ROLES_KEY } from '../../common/decorators/project-roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { ApproveDto, CreateApprovalDto, RejectDto } from './dto';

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

describe('ApprovalsController', () => {
  let controller: ApprovalsController;
  let approversMock: jest.Mock<Promise<unknown[]>, [string]>;
  let listMock: jest.Mock<Promise<unknown[]>, [string, string]>;
  let getMock: jest.Mock<Promise<unknown>, [string, string]>;
  let createMock: jest.Mock<Promise<unknown>, [string, CreateApprovalDto]>;
  let approveMock: jest.Mock<
    Promise<unknown>,
    [string, string, string | undefined]
  >;
  let rejectMock: jest.Mock<Promise<unknown>, [string, string, string]>;
  let cancelMock: jest.Mock<Promise<unknown>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validApproverUuid = '22222222-2222-4222-8222-222222222222';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    approversMock = jest.fn<Promise<unknown[]>, [string]>();
    listMock = jest.fn<Promise<unknown[]>, [string, string]>();
    getMock = jest.fn<Promise<unknown>, [string, string]>();
    createMock = jest.fn<Promise<unknown>, [string, CreateApprovalDto]>();
    approveMock = jest.fn<
      Promise<unknown>,
      [string, string, string | undefined]
    >();
    rejectMock = jest.fn<Promise<unknown>, [string, string, string]>();
    cancelMock = jest.fn<Promise<unknown>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [ApprovalsController],
      providers: [
        {
          provide: ApprovalsService,
          useValue: {
            approvers: approversMock,
            list: listMock,
            get: getMock,
            create: createMock,
            approve: approveMock,
            reject: rejectMock,
            cancel: cancelMock,
          },
        },
        {
          provide: PrismaService,
          useValue: { userRole: { findMany: jest.fn() } },
        },
      ],
    }).compile();

    controller = moduleRef.get(ApprovalsController);
  });

  describe('metadata, guards, and permissions', () => {
    it('configures route prefix, jwt + permissions guards, class-level approval.submit permission, and route metadata', () => {
      expect(Reflect.getMetadata(PATH_METADATA, ApprovalsController)).toBe(
        'approvals',
      );
      expect(Reflect.getMetadata(GUARDS_METADATA, ApprovalsController)).toEqual(
        [AuthGuard('jwt'), PermissionsGuard],
      );
      expect(Reflect.getMetadata(PERMISSIONS_KEY, ApprovalsController)).toEqual(
        ['approval.submit'],
      );
      expect(
        Reflect.getMetadata(PROJECT_ROLES_KEY, ApprovalsController),
      ).toBeUndefined();

      const expected: Array<[string, string, RequestMethod]> = [
        ['approvers', 'approvers', RequestMethod.GET],
        ['list', '/', RequestMethod.GET],
        ['get', ':id', RequestMethod.GET],
        ['create', '/', RequestMethod.POST],
        ['approve', ':id/approve', RequestMethod.POST],
        ['reject', ':id/reject', RequestMethod.POST],
        ['cancel', ':id/cancel', RequestMethod.POST],
      ];

      for (const [handler, path, method] of expected) {
        const fn = getMethod(ApprovalsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
        expect(Reflect.getMetadata(PERMISSIONS_KEY, fn)).toBeUndefined();
        expect(Reflect.getMetadata(PROJECT_ROLES_KEY, fn)).toBeUndefined();
      }

      const argsMeta = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        ApprovalsController,
        'list',
      ) as Record<string, RouteArgMetadataEntry> | undefined;
      const scopeEntry = Object.entries(argsMeta ?? {})
        .filter(([key]) => key.startsWith(`${RouteParamtypes.QUERY}:`))
        .map(([, value]) => value)
        .find((item) => item.data === 'scope');
      expect(scopeEntry).toBeDefined();
    });
  });

  describe('delegation', () => {
    it('delegates all handlers with defaults and propagates service errors', async () => {
      approversMock.mockResolvedValue([{ id: validApproverUuid }]);
      await expect(controller.approvers(currentUser)).resolves.toEqual([
        { id: validApproverUuid },
      ]);
      expect(approversMock).toHaveBeenCalledWith('u-1');

      listMock.mockResolvedValue([{ id: validUuid }]);
      await expect(controller.list(currentUser)).resolves.toEqual([
        { id: validUuid },
      ]);
      expect(listMock).toHaveBeenLastCalledWith('u-1', 'mine');

      listMock.mockResolvedValueOnce([]);
      await expect(controller.list(currentUser, 'inbox')).resolves.toEqual([]);
      expect(listMock).toHaveBeenLastCalledWith('u-1', 'inbox');

      getMock.mockResolvedValue({ id: validUuid });
      await expect(controller.get(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
      });
      expect(getMock).toHaveBeenCalledWith(validUuid, 'u-1');

      const createDto: CreateApprovalDto = {
        type: ApprovalType.leave,
        title: '请假一天',
        approverId: validApproverUuid,
      };
      createMock.mockResolvedValue({ id: validUuid, ...createDto });
      await expect(controller.create(currentUser, createDto)).resolves.toEqual({
        id: validUuid,
        ...createDto,
      });
      expect(createMock).toHaveBeenCalledWith('u-1', createDto);

      approveMock.mockResolvedValueOnce({ id: validUuid, status: 'approved' });
      await expect(
        controller.approve(validUuid, currentUser, { comment: '同意' }),
      ).resolves.toEqual({ id: validUuid, status: 'approved' });
      expect(approveMock).toHaveBeenLastCalledWith(validUuid, 'u-1', '同意');

      approveMock.mockResolvedValueOnce({ id: validUuid, status: 'approved' });
      await expect(
        controller.approve(validUuid, currentUser, {}),
      ).resolves.toEqual({ id: validUuid, status: 'approved' });
      expect(approveMock).toHaveBeenLastCalledWith(validUuid, 'u-1', undefined);

      rejectMock.mockResolvedValue({ id: validUuid, status: 'rejected' });
      await expect(
        controller.reject(validUuid, currentUser, { comment: '材料不全' }),
      ).resolves.toEqual({ id: validUuid, status: 'rejected' });
      expect(rejectMock).toHaveBeenCalledWith(validUuid, 'u-1', '材料不全');

      cancelMock.mockResolvedValue({ id: validUuid, status: 'cancelled' });
      await expect(controller.cancel(validUuid, currentUser)).resolves.toEqual({
        id: validUuid,
        status: 'cancelled',
      });
      expect(cancelMock).toHaveBeenCalledWith(validUuid, 'u-1');

      listMock.mockRejectedValueOnce(new BadRequestException('invalid scope'));
      await expect(controller.list(currentUser, 'bad')).rejects.toThrow(
        new BadRequestException('invalid scope'),
      );

      cancelMock.mockRejectedValueOnce(new Error('forbidden'));
      await expect(controller.cancel(validUuid, currentUser)).rejects.toThrow(
        'forbidden',
      );
    });
  });

  describe('ParseUUIDPipe and DTO validation', () => {
    const uuidPipe = new ParseUUIDPipe();
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('binds ParseUUIDPipe on get, approve, reject, and cancel :id params and rejects invalid UUIDs', async () => {
      for (const handler of ['get', 'approve', 'reject', 'cancel']) {
        expectParamParseUUIDPipe(ApprovalsController, handler, ['id']);
      }

      await expect(
        uuidPipe.transform(validUuid, { type: 'param', data: 'id' }),
      ).resolves.toBe(validUuid);
      await expect(
        uuidPipe.transform('not-a-uuid', { type: 'param', data: 'id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CreateApprovalDto boundaries, date transformation, and rejects invalid payloads', async () => {
      for (const type of Object.values(ApprovalType)) {
        const parsed = await validateBody(pipe, CreateApprovalDto, {
          type,
          title: 'a',
          approverId: validApproverUuid,
        });
        expect(parsed).toBeInstanceOf(CreateApprovalDto);
      }

      const full = await validateBody(pipe, CreateApprovalDto, {
        type: ApprovalType.trip,
        title: 'a'.repeat(100),
        content: 'b'.repeat(2000),
        startDate: '2026-06-01',
        endDate: '2026-06-02T00:00:00.000Z',
        approverId: validApproverUuid,
      });
      expect(full).toBeInstanceOf(CreateApprovalDto);
      expect(full.startDate).toBeInstanceOf(Date);
      expect(full.endDate).toBeInstanceOf(Date);

      expect(
        await validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '   ',
          content: '',
          approverId: validApproverUuid,
        }),
      ).toBeInstanceOf(CreateApprovalDto);

      await expect(validateBody(pipe, CreateApprovalDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: 'other',
          title: '请假',
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '',
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: 'a'.repeat(101),
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: 123,
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '请假',
          content: 'b'.repeat(2001),
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '请假',
          content: 123,
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '请假',
          startDate: 'not-a-date',
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '请假',
          endDate: '',
          approverId: validApproverUuid,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '请假',
          approverId: 'bad-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, CreateApprovalDto, {
          type: ApprovalType.leave,
          title: '请假',
          approverId: validApproverUuid,
          extra: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates ApproveDto and RejectDto', async () => {
      expect(await validateBody(pipe, ApproveDto, {})).toBeInstanceOf(
        ApproveDto,
      );
      expect(
        await validateBody(pipe, ApproveDto, { comment: '' }),
      ).toBeInstanceOf(ApproveDto);
      expect(
        await validateBody(pipe, ApproveDto, { comment: 'a'.repeat(500) }),
      ).toBeInstanceOf(ApproveDto);

      await expect(
        validateBody(pipe, ApproveDto, { comment: 'a'.repeat(501) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, ApproveDto, { comment: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, ApproveDto, { comment: 'ok', extra: true }),
      ).rejects.toThrow(BadRequestException);

      expect(
        await validateBody(pipe, RejectDto, { comment: 'a' }),
      ).toBeInstanceOf(RejectDto);
      expect(
        await validateBody(pipe, RejectDto, { comment: 'a'.repeat(500) }),
      ).toBeInstanceOf(RejectDto);
      expect(
        await validateBody(pipe, RejectDto, { comment: '   ' }),
      ).toBeInstanceOf(RejectDto);

      await expect(validateBody(pipe, RejectDto, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        validateBody(pipe, RejectDto, { comment: '' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RejectDto, { comment: 'a'.repeat(501) }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RejectDto, { comment: 123 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validateBody(pipe, RejectDto, { comment: 'no', extra: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
