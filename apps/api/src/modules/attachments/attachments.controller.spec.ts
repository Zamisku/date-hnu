import {
  BadRequestException,
  ExecutionContext,
  INestApplication,
  ParseUUIDPipe,
  RequestMethod,
  StreamableFile,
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
import { AttachmentEntityType, ProjectRole } from '@prisma/client';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import request from 'supertest';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AttachmentsController } from './attachments.controller';
import {
  AttachmentsService,
  type AttachmentDownloadPayload,
  type UploadedAttachmentFile,
} from './attachments.service';
import { ListAttachmentsQueryDto, UploadAttachmentDto } from './dto';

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

async function validatePayload<T>(
  pipe: ValidationPipe,
  metatype: new () => T,
  type: 'body' | 'query',
  payload: Record<string, unknown>,
): Promise<T> {
  return (await pipe.transform(payload, { type, metatype })) as T;
}

describe('AttachmentsController', () => {
  let controller: AttachmentsController;
  let uploadMock: jest.Mock<
    Promise<unknown>,
    [string, AttachmentEntityType, string, UploadedAttachmentFile | undefined]
  >;
  let listMock: jest.Mock<
    Promise<unknown[]>,
    [string, AttachmentEntityType, string]
  >;
  let prepareDownloadMock: jest.Mock<
    Promise<AttachmentDownloadPayload>,
    [string, string]
  >;
  let removeMock: jest.Mock<Promise<unknown>, [string, string]>;

  const validUuid = '11111111-1111-4111-8111-111111111111';
  const currentUser = { id: 'u-1', username: 'alice' };

  beforeEach(async () => {
    uploadMock = jest.fn<
      Promise<unknown>,
      [string, AttachmentEntityType, string, UploadedAttachmentFile | undefined]
    >();
    listMock = jest.fn<
      Promise<unknown[]>,
      [string, AttachmentEntityType, string]
    >();
    prepareDownloadMock = jest.fn<
      Promise<AttachmentDownloadPayload>,
      [string, string]
    >();
    removeMock = jest.fn<Promise<unknown>, [string, string]>();

    const moduleRef = await Test.createTestingModule({
      controllers: [AttachmentsController],
      providers: [
        {
          provide: AttachmentsService,
          useValue: {
            upload: uploadMock,
            list: listMock,
            prepareDownload: prepareDownloadMock,
            remove: removeMock,
          },
        },
      ],
    }).compile();

    controller = moduleRef.get(AttachmentsController);
  });

  describe('metadata, guards, pipes, and DTO validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('configures route prefix, jwt guard, route methods/paths, and ParseUUIDPipe', () => {
      expect(Reflect.getMetadata(PATH_METADATA, AttachmentsController)).toBe(
        'attachments',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, AttachmentsController),
      ).toEqual([AuthGuard('jwt')]);

      const expected: Array<[string, string, RequestMethod]> = [
        ['upload', '/', RequestMethod.POST],
        ['list', '/', RequestMethod.GET],
        ['download', ':id/download', RequestMethod.GET],
        ['remove', ':id', RequestMethod.DELETE],
      ];
      for (const [handler, routePath, method] of expected) {
        const fn = getMethod(AttachmentsController.prototype, handler);
        expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(routePath);
        expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method);
      }

      expectParamParseUUIDPipe(AttachmentsController, 'download', ['id']);
      expectParamParseUUIDPipe(AttachmentsController, 'remove', ['id']);
    });

    it('validates UploadAttachmentDto and ListAttachmentsQueryDto across all 5 entity types and rejects invalid inputs', async () => {
      for (const entityType of [
        'task',
        'project',
        'approval',
        'report',
        'document',
      ]) {
        await expect(
          validatePayload(pipe, UploadAttachmentDto, 'body', {
            entityType,
            entityId: validUuid,
          }),
        ).resolves.toBeInstanceOf(UploadAttachmentDto);

        await expect(
          validatePayload(pipe, ListAttachmentsQueryDto, 'query', {
            entityType,
            entityId: validUuid,
          }),
        ).resolves.toBeInstanceOf(ListAttachmentsQueryDto);
      }

      await expect(
        validatePayload(pipe, UploadAttachmentDto, 'body', {
          entityType: 'invalid_entity',
          entityId: validUuid,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        validatePayload(pipe, UploadAttachmentDto, 'body', {
          entityType: 'project',
          entityId: 'not-a-uuid',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        validatePayload(pipe, UploadAttachmentDto, 'body', {
          entityType: 'project',
          entityId: validUuid,
          extra: 'denied',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        validatePayload(pipe, ListAttachmentsQueryDto, 'query', {
          entityType: 'bad',
          entityId: validUuid,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        validatePayload(pipe, ListAttachmentsQueryDto, 'query', {
          entityType: 'project',
          entityId: 'not-a-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('delegation', () => {
    it('delegates upload, list, download (StreamableFile), and remove to service', async () => {
      const file: UploadedAttachmentFile = {
        originalname: 'spec.txt',
        mimetype: 'text/plain',
        size: 4,
        buffer: Buffer.from('test'),
      };
      uploadMock.mockResolvedValue({ id: validUuid, originalName: 'spec.txt' });
      await expect(
        controller.upload(
          currentUser,
          { entityType: AttachmentEntityType.project, entityId: validUuid },
          file,
        ),
      ).resolves.toEqual({ id: validUuid, originalName: 'spec.txt' });
      expect(uploadMock).toHaveBeenCalledWith(
        'u-1',
        AttachmentEntityType.project,
        validUuid,
        file,
      );

      listMock.mockResolvedValue([{ id: validUuid }]);
      await expect(
        controller.list(currentUser, {
          entityType: AttachmentEntityType.task,
          entityId: validUuid,
        }),
      ).resolves.toEqual([{ id: validUuid }]);
      expect(listMock).toHaveBeenCalledWith(
        'u-1',
        AttachmentEntityType.task,
        validUuid,
      );

      const fakeStream = Readable.from([
        Buffer.from('abc'),
      ]) as unknown as fs.ReadStream;
      prepareDownloadMock.mockResolvedValue({
        stream: fakeStream,
        mimeType: 'application/pdf',
        contentDisposition:
          'attachment; filename="receipt.pdf"; filename*=UTF-8\'\'receipt.pdf',
        size: 3,
      });
      const result = await controller.download(validUuid, currentUser);
      expect(result).toBeInstanceOf(StreamableFile);
      expect(result.getHeaders()).toEqual({
        type: 'application/pdf',
        disposition:
          'attachment; filename="receipt.pdf"; filename*=UTF-8\'\'receipt.pdf',
        length: 3,
      });

      removeMock.mockResolvedValue({ ok: true });
      await expect(controller.remove(validUuid, currentUser)).resolves.toEqual({
        ok: true,
      });
      expect(removeMock).toHaveBeenCalledWith(validUuid, 'u-1');
    });
  });

  describe('HTTP multipart & streaming integration', () => {
    let app: INestApplication;
    let tmpUploadDir: string;
    let prevUploadDir: string | undefined;
    const storedAttachments = new Map<
      string,
      {
        id: string;
        originalName: string;
        storedName: string;
        mimeType: string;
        size: number;
        entityType: AttachmentEntityType;
        entityId: string;
        uploaderId: string;
        uploader: { id: string; username: string };
        createdAt: Date;
      }
    >();

    const projectId = '33333333-3333-4333-8333-333333333333';
    const attId = '44444444-4444-4444-8444-444444444444';

    beforeEach(async () => {
      prevUploadDir = process.env.UPLOAD_DIR;
      tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-att-http-'));
      process.env.UPLOAD_DIR = tmpUploadDir;
      storedAttachments.clear();

      const moduleRef = await Test.createTestingModule({
        controllers: [AttachmentsController],
        providers: [
          AttachmentsService,
          {
            provide: PrismaService,
            useValue: {
              project: {
                findUnique: jest.fn(({ where }: { where: { id: string } }) =>
                  where.id === projectId
                    ? Promise.resolve({ id: projectId, ownerId: 'u-1' })
                    : Promise.resolve(null),
                ),
              },
              projectMember: {
                findUnique: jest.fn(() =>
                  Promise.resolve({ projectRole: ProjectRole.owner }),
                ),
              },
              attachment: {
                create: jest.fn(
                  ({ data }: { data: Record<string, unknown> }) => {
                    const row = {
                      id: attId,
                      originalName: data.originalName as string,
                      storedName: data.storedName as string,
                      mimeType: data.mimeType as string,
                      size: data.size as number,
                      entityType: data.entityType as AttachmentEntityType,
                      entityId: data.entityId as string,
                      uploaderId: data.uploaderId as string,
                      uploader: { id: 'u-1', username: 'alice' },
                      createdAt: new Date('2026-06-15T10:00:00.000Z'),
                    };
                    storedAttachments.set(row.id, row);
                    return Promise.resolve(row);
                  },
                ),
                findMany: jest.fn(() =>
                  Promise.resolve(Array.from(storedAttachments.values())),
                ),
                findUnique: jest.fn(({ where }: { where: { id: string } }) =>
                  Promise.resolve(storedAttachments.get(where.id) ?? null),
                ),
                delete: jest.fn(({ where }: { where: { id: string } }) => {
                  const existing = storedAttachments.get(where.id);
                  storedAttachments.delete(where.id);
                  return Promise.resolve(existing);
                }),
              },
              userRole: {
                findFirst: jest.fn(() => Promise.resolve(null)),
                findMany: jest.fn(() => Promise.resolve([])),
              },
            },
          },
          {
            provide: AuditService,
            useValue: { write: jest.fn(() => Promise.resolve(undefined)) },
          },
        ],
      })
        .overrideGuard(AuthGuard('jwt'))
        .useValue({
          canActivate: (ctx: ExecutionContext) => {
            const req = ctx
              .switchToHttp()
              .getRequest<{ user?: { id: string; username: string } }>();
            req.user = currentUser;
            return true;
          },
        })
        .compile();

      app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api');
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
      );
      app.useGlobalFilters(new HttpExceptionFilter());
      await app.init();
    });

    afterEach(async () => {
      await app.close();
      if (prevUploadDir === undefined) {
        delete process.env.UPLOAD_DIR;
      } else {
        process.env.UPLOAD_DIR = prevUploadDir;
      }
      fs.rmSync(tmpUploadDir, { recursive: true, force: true });
    });

    it('handles multipart upload with path traversal filename, lists, downloads byte-exact binary+UTF8, and deletes', async () => {
      const server = app.getHttpServer() as Parameters<typeof request>[0];
      const payload = Buffer.concat([
        Buffer.from([0x00, 0x01, 0x89, 0x50, 0x4e, 0x47, 0xff]),
        Buffer.from('实验室测试附件内容-UTF8-end', 'utf8'),
      ]);

      // Missing file -> 400
      const noFileRes = await request(server)
        .post('/api/attachments')
        .field('entityType', 'project')
        .field('entityId', projectId);
      expect(noFileRes.status).toBe(400);

      // Invalid entityType -> 400
      const badTypeRes = await request(server)
        .post('/api/attachments')
        .field('entityType', 'invalid_entity')
        .field('entityId', projectId)
        .attach('file', payload, 'a.txt');
      expect(badTypeRes.status).toBe(400);

      // Non-UUID download -> 400
      const badUuidDl = await request(server).get(
        '/api/attachments/not-a-uuid/download',
      );
      expect(badUuidDl.status).toBe(400);

      // Upload with path-traversal filename -> 201 & sanitized
      const uploadRes = await request(server)
        .post('/api/attachments')
        .field('entityType', 'project')
        .field('entityId', projectId)
        .attach('file', payload, {
          filename: '../../evil.bin',
          contentType: 'application/octet-stream',
        });
      expect(uploadRes.status).toBe(201);
      const uploaded = uploadRes.body as {
        id: string;
        originalName: string;
        size: number;
      };
      expect(uploaded.originalName).toBe('evil.bin');
      expect(uploaded.originalName).not.toContain('..');
      expect(uploaded.originalName).not.toContain('/');
      expect(uploaded.originalName).not.toContain('\\');
      expect(uploaded.size).toBe(payload.length);

      // List -> 200
      const listRes = await request(server).get(
        `/api/attachments?entityType=project&entityId=${projectId}`,
      );
      expect(listRes.status).toBe(200);
      expect((listRes.body as Array<{ id: string }>).length).toBe(1);

      // Download -> 200 byte-exact & safe Content-Disposition
      const dlRes = await request(server)
        .get(`/api/attachments/${uploaded.id}/download`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers['content-disposition']).toBeTruthy();
      expect(dlRes.headers['content-disposition']).not.toContain('..');
      expect(dlRes.headers['content-disposition']).not.toContain('/');
      expect(dlRes.headers['content-disposition']).not.toContain('\\');
      expect(Buffer.isBuffer(dlRes.body)).toBe(true);
      expect((dlRes.body as Buffer).equals(payload)).toBe(true);

      // Delete -> 200 & subsequent download -> 404
      const delRes = await request(server).delete(
        `/api/attachments/${uploaded.id}`,
      );
      expect(delRes.status).toBe(200);

      const dlAfter = await request(server).get(
        `/api/attachments/${uploaded.id}/download`,
      );
      expect(dlAfter.status).toBe(404);
    });
  });
});
