import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';
import { UsersService } from './users.service';

const mockHash = jest.fn<Promise<string>, [string]>();

jest.mock('argon2', () => ({
  hash: (plain: string) => mockHash(plain),
}));

interface UserRow {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  status: 'active' | 'disabled';
  departmentId: string | null;
  createdAt: Date;
  department: { id: string; name: string } | null;
  roles: { role: { code: string; name: string } }[];
}

interface RoleRow {
  id: string;
  code: string;
  name: string;
}

function makeUserRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 'u-1',
    username: 'alice',
    email: 'alice@example.com',
    studentNo: '20240001',
    status: 'active',
    departmentId: 'd-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    department: { id: 'd-1', name: 'NLP组' },
    roles: [{ role: { code: 'user', name: '普通成员' } }],
    ...overrides,
  };
}

describe('UsersService', () => {
  let service: UsersService;
  let userFindManyMock: jest.Mock<Promise<unknown[]>, [unknown]>;
  let userFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let userFindUniqueOrThrowMock: jest.Mock<Promise<UserRow>, [unknown]>;
  let userCreateMock: jest.Mock<Promise<UserRow>, [unknown]>;
  let userUpdateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let roleFindManyMock: jest.Mock<Promise<RoleRow[]>, [unknown]>;
  let userRoleDeleteManyMock: jest.Mock<unknown, [unknown]>;
  let userRoleCreateManyMock: jest.Mock<unknown, [unknown]>;
  let refreshUpdateManyMock: jest.Mock<Promise<{ count: number }>, [unknown]>;
  let transactionMock: jest.Mock<Promise<unknown[]>, [unknown[]]>;
  let auditWriteMock: jest.Mock<
    Promise<unknown>,
    [string | null, string, string, string, string]
  >;
  let disconnectUserMock: jest.Mock<void, [string]>;

  beforeEach(async () => {
    mockHash.mockReset();

    userFindManyMock = jest.fn<Promise<unknown[]>, [unknown]>();
    userFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    userFindUniqueOrThrowMock = jest.fn<Promise<UserRow>, [unknown]>();
    userCreateMock = jest.fn<Promise<UserRow>, [unknown]>();
    userUpdateMock = jest.fn<Promise<unknown>, [unknown]>();
    roleFindManyMock = jest.fn<Promise<RoleRow[]>, [unknown]>();
    userRoleDeleteManyMock = jest.fn<unknown, [unknown]>();
    userRoleCreateManyMock = jest.fn<unknown, [unknown]>();
    refreshUpdateManyMock = jest.fn<Promise<{ count: number }>, [unknown]>();
    transactionMock = jest.fn<Promise<unknown[]>, [unknown[]]>();
    auditWriteMock = jest.fn<
      Promise<unknown>,
      [string | null, string, string, string, string]
    >();
    disconnectUserMock = jest.fn<void, [string]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findMany: userFindManyMock,
              findUnique: userFindUniqueMock,
              findUniqueOrThrow: userFindUniqueOrThrowMock,
              create: userCreateMock,
              update: userUpdateMock,
            },
            role: { findMany: roleFindManyMock },
            userRole: {
              deleteMany: userRoleDeleteManyMock,
              createMany: userRoleCreateManyMock,
            },
            refreshToken: { updateMany: refreshUpdateManyMock },
            $transaction: transactionMock,
          },
        },
        {
          provide: AuditService,
          useValue: { write: auditWriteMock },
        },
        {
          provide: RealtimeService,
          useValue: { disconnectUser: disconnectUserMock },
        },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  describe('list', () => {
    it('queries users ordered by createdAt asc and flattens roles', async () => {
      const row = makeUserRow();
      userFindManyMock.mockResolvedValue([row]);

      const result = await service.list();

      expect(userFindManyMock).toHaveBeenCalledWith({
        select: expect.any(Object) as unknown,
        orderBy: { createdAt: 'asc' },
      });
      expect(result).toEqual([
        {
          id: 'u-1',
          username: 'alice',
          email: 'alice@example.com',
          studentNo: '20240001',
          status: 'active',
          department: { id: 'd-1', name: 'NLP组' },
          roles: [{ code: 'user', name: '普通成员' }],
          createdAt: row.createdAt,
        },
      ]);
    });
  });

  describe('picker', () => {
    it('omits OR filter when query is blank', async () => {
      userFindManyMock.mockResolvedValue([]);
      await service.picker('   ');

      expect(userFindManyMock).toHaveBeenCalledWith({
        where: { status: 'active' },
        select: { id: true, username: true, email: true },
        orderBy: { username: 'asc' },
        take: 50,
      });
    });

    it('trims keyword and adds case-insensitive username/email filter', async () => {
      const rows = [{ id: 'u-1', username: 'alice', email: 'alice@lab.edu' }];
      userFindManyMock.mockResolvedValue(rows);

      await expect(service.picker(' ali ')).resolves.toEqual(rows);
      expect(userFindManyMock).toHaveBeenCalledWith({
        where: {
          status: 'active',
          OR: [
            { username: { contains: 'ali', mode: 'insensitive' } },
            { email: { contains: 'ali', mode: 'insensitive' } },
          ],
        },
        select: { id: true, username: true, email: true },
        orderBy: { username: 'asc' },
        take: 50,
      });
    });
  });

  describe('updateProfile', () => {
    it('updates profile fields for current user', async () => {
      const updated = {
        id: 'u-1',
        phone: '13811112222',
        office: 'B202',
        advisor: 'Prof. Li',
        researchInterest: 'LLM',
      };
      userUpdateMock.mockResolvedValue(updated);

      await expect(
        service.updateProfile('u-1', {
          phone: '13811112222',
          office: 'B202',
          advisor: 'Prof. Li',
          researchInterest: 'LLM',
        }),
      ).resolves.toEqual(updated);

      expect(userUpdateMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: {
          phone: '13811112222',
          office: 'B202',
          advisor: 'Prof. Li',
          researchInterest: 'LLM',
        },
        select: {
          id: true,
          phone: true,
          office: true,
          advisor: true,
          researchInterest: true,
        },
      });
    });
  });

  describe('create', () => {
    it('defaults roleCodes to ["user"], hashes password, and returns view', async () => {
      roleFindManyMock.mockResolvedValue([
        { id: 'r-user', code: 'user', name: '普通成员' },
      ]);
      mockHash.mockResolvedValue('$argon2id$pw');
      const created = makeUserRow();
      userCreateMock.mockResolvedValue(created);

      const res = await service.create({
        username: 'alice',
        email: 'alice@example.com',
        password: 'Password1',
        studentNo: '20240001',
        departmentId: 'd-1',
      });

      expect(roleFindManyMock).toHaveBeenCalledWith({
        where: { code: { in: ['user'] } },
      });
      expect(mockHash).toHaveBeenCalledWith('Password1');
      expect(userCreateMock).toHaveBeenCalledWith({
        data: {
          username: 'alice',
          email: 'alice@example.com',
          studentNo: '20240001',
          passwordHash: '$argon2id$pw',
          departmentId: 'd-1',
          roles: { create: [{ roleId: 'r-user' }] },
        },
        select: expect.any(Object) as unknown,
      });
      expect(res.roles).toEqual([{ code: 'user', name: '普通成员' }]);
      expect(auditWriteMock).not.toHaveBeenCalled();
    });

    it('creates user with explicit custom roleCodes mapped into roles.create', async () => {
      roleFindManyMock.mockResolvedValue([
        { id: 'r-pm', code: 'pm', name: '项目经理' },
        { id: 'r-admin', code: 'admin', name: '超级管理员' },
      ]);
      mockHash.mockResolvedValue('$argon2id$pw2');
      const created = makeUserRow({
        id: 'u-custom',
        username: 'carol',
        email: 'carol@example.com',
        roles: [
          { role: { code: 'pm', name: '项目经理' } },
          { role: { code: 'admin', name: '超级管理员' } },
        ],
      });
      userCreateMock.mockResolvedValue(created);

      const res = await service.create({
        username: 'carol',
        email: 'carol@example.com',
        password: 'Password1',
        roleCodes: ['pm', 'admin'],
      });

      expect(roleFindManyMock).toHaveBeenCalledWith({
        where: { code: { in: ['pm', 'admin'] } },
      });
      expect(userCreateMock).toHaveBeenCalledWith({
        data: {
          username: 'carol',
          email: 'carol@example.com',
          studentNo: undefined,
          passwordHash: '$argon2id$pw2',
          departmentId: undefined,
          roles: {
            create: [{ roleId: 'r-pm' }, { roleId: 'r-admin' }],
          },
        },
        select: expect.any(Object) as unknown,
      });
      expect(res.roles).toEqual([
        { code: 'pm', name: '项目经理' },
        { code: 'admin', name: '超级管理员' },
      ]);
    });

    it('rejects empty roleCodes, unknown role codes, and duplicate roleCodes', async () => {
      await expect(
        service.create({
          username: 'alice',
          email: 'alice@example.com',
          password: 'Password1',
          roleCodes: [],
        }),
      ).rejects.toThrow(new BadRequestException('至少指定一个角色'));

      roleFindManyMock.mockResolvedValueOnce([
        { id: 'r-user', code: 'user', name: '普通成员' },
      ]);
      await expect(
        service.create({
          username: 'alice',
          email: 'alice@example.com',
          password: 'Password1',
          roleCodes: ['user', 'ghost'],
        }),
      ).rejects.toThrow(new BadRequestException('不存在的角色：ghost'));

      roleFindManyMock.mockResolvedValueOnce([
        { id: 'r-user', code: 'user', name: '普通成员' },
      ]);
      await expect(
        service.create({
          username: 'alice',
          email: 'alice@example.com',
          password: 'Password1',
          roleCodes: ['user', 'user'],
        }),
      ).rejects.toThrow(new BadRequestException('不存在的角色：'));
    });

    it('maps Prisma P2002 to ConflictException and rethrows other errors', async () => {
      roleFindManyMock.mockResolvedValue([
        { id: 'r-user', code: 'user', name: '普通成员' },
      ]);
      mockHash.mockResolvedValue('$argon2id$pw');

      userCreateMock.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['email'] },
        }),
      );
      await expect(
        service.create({
          username: 'alice',
          email: 'alice@example.com',
          password: 'Password1',
        }),
      ).rejects.toThrow(new ConflictException('已存在相同的 email'));

      userCreateMock.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: '6.19.3',
        }),
      );
      await expect(
        service.create({
          username: 'alice',
          email: 'alice@example.com',
          password: 'Password1',
        }),
      ).rejects.toThrow(new ConflictException('已存在相同的 用户名或邮箱'));

      const dbErr = new Error('connection refused');
      userCreateMock.mockRejectedValueOnce(dbErr);
      await expect(
        service.create({
          username: 'alice',
          email: 'alice@example.com',
          password: 'Password1',
        }),
      ).rejects.toThrow(dbErr);
    });
  });

  describe('update and disable', () => {
    it('throws NotFoundException when target user does not exist', async () => {
      userFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.update('missing', 'op-1', { email: 'new@example.com' }),
      ).rejects.toThrow(new NotFoundException('用户不存在'));
    });

    it('prevents operator from disabling their own account', async () => {
      userFindUniqueMock.mockResolvedValue({
        id: 'op-1',
        username: 'admin',
        status: 'active',
      });

      await expect(
        service.update('op-1', 'op-1', { status: 'disabled' }),
      ).rejects.toThrow(new BadRequestException('不能停用自己的账号'));
      await expect(service.disable('op-1', 'op-1')).rejects.toThrow(
        new BadRequestException('不能停用自己的账号'),
      );
      expect(userUpdateMock).not.toHaveBeenCalled();
    });

    it('writes audit log and revokes tokens when disabling another user', async () => {
      userFindUniqueMock.mockResolvedValue({
        id: 'u-2',
        username: 'bob',
        status: 'active',
      });
      userUpdateMock.mockResolvedValue(
        makeUserRow({ id: 'u-2', username: 'bob', status: 'disabled' }),
      );
      auditWriteMock.mockResolvedValue(undefined);
      refreshUpdateManyMock.mockResolvedValue({ count: 1 });

      const res = await service.disable('u-2', 'op-1');

      expect(res.status).toBe('disabled');
      expect(auditWriteMock).toHaveBeenCalledWith(
        'op-1',
        'user.status',
        'user',
        'u-2',
        '停用了用户 bob',
      );
      expect(refreshUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-2', revokedAt: null },
        data: { revokedAt: expect.any(Date) as Date },
      });
      expect(disconnectUserMock).toHaveBeenCalledWith('u-2');
    });

    it('writes audit log without revoking tokens when re-enabling user', async () => {
      userFindUniqueMock.mockResolvedValue({
        id: 'u-2',
        username: 'bob',
        status: 'disabled',
      });
      userUpdateMock.mockResolvedValue(
        makeUserRow({ id: 'u-2', username: 'bob', status: 'active' }),
      );
      auditWriteMock.mockResolvedValue(undefined);

      await service.update('u-2', 'op-1', { status: 'active' });

      expect(auditWriteMock).toHaveBeenCalledWith(
        'op-1',
        'user.status',
        'user',
        'u-2',
        '启用了用户 bob',
      );
      expect(refreshUpdateManyMock).not.toHaveBeenCalled();
      expect(disconnectUserMock).not.toHaveBeenCalled();
    });

    it('skips audit and token revocation on non-status patch when status is undefined', async () => {
      userFindUniqueMock.mockResolvedValue({
        id: 'u-1',
        username: 'alice',
        status: 'active',
      });
      userUpdateMock.mockResolvedValue(
        makeUserRow({
          email: 'new@example.com',
          departmentId: 'd-2',
          department: { id: 'd-2', name: 'CV组' },
        }),
      );

      const res = await service.update('u-1', 'op-1', {
        email: 'new@example.com',
        departmentId: 'd-2',
      });

      expect(userUpdateMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { email: 'new@example.com', departmentId: 'd-2' },
        select: expect.any(Object) as unknown,
      });
      expect(res.email).toBe('new@example.com');
      expect(res.department).toEqual({ id: 'd-2', name: 'CV组' });
      expect(auditWriteMock).not.toHaveBeenCalled();
      expect(refreshUpdateManyMock).not.toHaveBeenCalled();
    });

    it('skips audit and token revocation when status is unchanged and handles P2002', async () => {
      userFindUniqueMock.mockResolvedValue({
        id: 'u-1',
        username: 'alice',
        status: 'active',
      });
      userUpdateMock.mockResolvedValueOnce(
        makeUserRow({ departmentId: null, department: null }),
      );

      const res = await service.update('u-1', 'u-1', {
        status: 'active',
        departmentId: null,
      });
      expect(res.department).toBeNull();
      expect(auditWriteMock).not.toHaveBeenCalled();
      expect(refreshUpdateManyMock).not.toHaveBeenCalled();

      userUpdateMock.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['email'] },
        }),
      );
      await expect(
        service.update('u-1', 'op-1', { email: 'taken@example.com' }),
      ).rejects.toThrow(new ConflictException('已存在相同的 email'));
    });
  });

  describe('resetPassword', () => {
    it('throws NotFoundException when user does not exist', async () => {
      userFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.resetPassword('missing', 'NewPass1'),
      ).rejects.toThrow(new NotFoundException('用户不存在'));
    });

    it('hashes new password, updates user, revokes active tokens, and does not write audit', async () => {
      userFindUniqueMock.mockResolvedValue({ id: 'u-1' });
      mockHash.mockResolvedValue('$argon2id$reset');
      userUpdateMock.mockResolvedValue({});
      refreshUpdateManyMock.mockResolvedValue({ count: 3 });

      await expect(service.resetPassword('u-1', 'NewPass1')).resolves.toEqual({
        ok: true,
      });
      expect(mockHash).toHaveBeenCalledWith('NewPass1');
      expect(userUpdateMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { passwordHash: '$argon2id$reset' },
      });
      expect(refreshUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) as Date },
      });
      expect(auditWriteMock).not.toHaveBeenCalled();
    });
  });

  describe('setRoles', () => {
    it('throws NotFoundException when user does not exist', async () => {
      userFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.setRoles('missing', 'op-1', ['user']),
      ).rejects.toThrow(new NotFoundException('用户不存在'));
    });

    it('rejects empty roleCodes, unknown role codes, and removing own admin role', async () => {
      userFindUniqueMock.mockResolvedValue({ id: 'op-1' });

      await expect(service.setRoles('op-1', 'op-1', [])).rejects.toThrow(
        new BadRequestException('至少指定一个角色'),
      );

      roleFindManyMock.mockResolvedValueOnce([
        { id: 'r-user', code: 'user', name: '普通成员' },
      ]);
      await expect(
        service.setRoles('op-1', 'op-1', ['user', 'bad']),
      ).rejects.toThrow(new BadRequestException('不存在的角色：bad'));

      roleFindManyMock.mockResolvedValueOnce([
        { id: 'r-pm', code: 'pm', name: '项目经理' },
      ]);
      await expect(service.setRoles('op-1', 'op-1', ['pm'])).rejects.toThrow(
        new BadRequestException('不能移除自己的超级管理员角色'),
      );
      expect(transactionMock).not.toHaveBeenCalled();
    });

    it('replaces roles in transaction, writes audit log, and returns updated view', async () => {
      userFindUniqueMock
        .mockResolvedValueOnce({ id: 'u-2' })
        .mockResolvedValueOnce({ username: 'bob' });
      roleFindManyMock.mockResolvedValue([
        { id: 'r-admin', code: 'admin', name: '超级管理员' },
        { id: 'r-pm', code: 'pm', name: '项目经理' },
      ]);
      userRoleDeleteManyMock.mockReturnValue('del-op');
      userRoleCreateManyMock.mockReturnValue('create-op');
      transactionMock.mockResolvedValue([{ count: 1 }, { count: 2 }]);
      auditWriteMock.mockResolvedValue(undefined);
      const updated = makeUserRow({
        id: 'u-2',
        username: 'bob',
        roles: [
          { role: { code: 'admin', name: '超级管理员' } },
          { role: { code: 'pm', name: '项目经理' } },
        ],
      });
      userFindUniqueOrThrowMock.mockResolvedValue(updated);

      const res = await service.setRoles('u-2', 'u-2', ['admin', 'pm']);

      expect(userRoleDeleteManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-2' },
      });
      expect(userRoleCreateManyMock).toHaveBeenCalledWith({
        data: [
          { userId: 'u-2', roleId: 'r-admin' },
          { userId: 'u-2', roleId: 'r-pm' },
        ],
      });
      expect(transactionMock).toHaveBeenCalledWith(['del-op', 'create-op']);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'u-2',
        'user.roles',
        'user',
        'u-2',
        '将用户 bob 的角色调整为超级管理员、项目经理',
      );
      expect(res.roles).toEqual([
        { code: 'admin', name: '超级管理员' },
        { code: 'pm', name: '项目经理' },
      ]);
    });

    it('allows operator to assign non-admin roles to another user and handles null target fallback', async () => {
      userFindUniqueMock
        .mockResolvedValueOnce({ id: 'u-2' })
        .mockResolvedValueOnce({ username: 'bob' });
      roleFindManyMock.mockResolvedValueOnce([
        { id: 'r-pm', code: 'pm', name: '项目经理' },
      ]);
      userRoleDeleteManyMock.mockReturnValue('del-op');
      userRoleCreateManyMock.mockReturnValue('create-op');
      transactionMock.mockResolvedValue([{ count: 1 }, { count: 1 }]);
      auditWriteMock.mockResolvedValue(undefined);
      userFindUniqueOrThrowMock.mockResolvedValueOnce(
        makeUserRow({
          id: 'u-2',
          username: 'bob',
          roles: [{ role: { code: 'pm', name: '项目经理' } }],
        }),
      );

      const res = await service.setRoles('u-2', 'op-1', ['pm']);

      expect(transactionMock).toHaveBeenCalledWith(['del-op', 'create-op']);
      expect(auditWriteMock).toHaveBeenCalledWith(
        'op-1',
        'user.roles',
        'user',
        'u-2',
        '将用户 bob 的角色调整为项目经理',
      );
      expect(res.roles).toEqual([{ code: 'pm', name: '项目经理' }]);

      userFindUniqueMock
        .mockResolvedValueOnce({ id: 'u-3' })
        .mockResolvedValueOnce(null);
      roleFindManyMock.mockResolvedValueOnce([
        { id: 'r-pm', code: 'pm', name: '项目经理' },
      ]);
      userFindUniqueOrThrowMock.mockResolvedValueOnce(
        makeUserRow({
          id: 'u-3',
          username: 'carol',
          roles: [{ role: { code: 'pm', name: '项目经理' } }],
        }),
      );

      await service.setRoles('u-3', 'op-1', ['pm']);
      expect(auditWriteMock).toHaveBeenLastCalledWith(
        'op-1',
        'user.roles',
        'user',
        'u-3',
        '将用户  的角色调整为项目经理',
      );
    });
  });
});
