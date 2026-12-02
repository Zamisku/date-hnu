import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

const mockHash = jest.fn<Promise<string>, [string]>();
const mockVerify = jest.fn<Promise<boolean>, [string, string]>();

jest.mock('argon2', () => ({
  hash: (plain: string) => mockHash(plain),
  verify: (digest: string, plain: string) => mockVerify(digest, plain),
}));

interface DbUser {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  phone: string;
  office: string;
  advisor: string;
  researchInterest: string;
  passwordHash: string;
  status: string;
  department: { id: string; name: string } | null;
  roles: {
    role: {
      code: string;
      name: string;
      permissions: { permission: { code: string } }[];
    };
  }[];
}

interface RefreshRecord {
  id: string;
  userId: string;
  tokenHash: string;
  revokedAt: Date | null;
  expiresAt: Date;
  user: DbUser;
}

function makeDbUser(overrides: Partial<DbUser> = {}): DbUser {
  return {
    id: 'u-1',
    username: 'alice',
    email: 'alice@example.com',
    studentNo: '20240001',
    phone: '13800000000',
    office: 'A101',
    advisor: 'Prof. Wang',
    researchInterest: 'AI',
    passwordHash: '$argon2id$hashed',
    status: 'active',
    department: { id: 'd-1', name: 'NLP组' },
    roles: [
      {
        role: {
          code: 'pm',
          name: '项目经理',
          permissions: [
            { permission: { code: 'project.create' } },
            { permission: { code: 'task.manage' } },
          ],
        },
      },
      {
        role: {
          code: 'member',
          name: '成员',
          permissions: [
            { permission: { code: 'task.manage' } },
            { permission: { code: 'doc.read' } },
          ],
        },
      },
    ],
    ...overrides,
  };
}

function sha256(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

describe('AuthService', () => {
  let service: AuthService;
  let userFindUniqueMock: jest.Mock<Promise<DbUser | null>, [unknown]>;
  let userFindUniqueOrThrowMock: jest.Mock<Promise<DbUser>, [unknown]>;
  let userUpdateMock: jest.Mock<Promise<DbUser>, [unknown]>;
  let refreshFindUniqueMock: jest.Mock<
    Promise<RefreshRecord | null>,
    [unknown]
  >;
  let refreshCreateMock: jest.Mock<Promise<{ id: string }>, [unknown]>;
  let refreshUpdateMock: jest.Mock<Promise<{ id: string }>, [unknown]>;
  let refreshUpdateManyMock: jest.Mock<Promise<{ count: number }>, [unknown]>;
  let jwtSignAsyncMock: jest.Mock<Promise<string>, [unknown, unknown]>;
  let usersCreateMock: jest.Mock<Promise<unknown>, [unknown]>;

  const originalSecret = process.env.JWT_ACCESS_SECRET;

  beforeEach(async () => {
    delete process.env.JWT_ACCESS_SECRET;
    mockHash.mockReset();
    mockVerify.mockReset();

    userFindUniqueMock = jest.fn<Promise<DbUser | null>, [unknown]>();
    userFindUniqueOrThrowMock = jest.fn<Promise<DbUser>, [unknown]>();
    userUpdateMock = jest.fn<Promise<DbUser>, [unknown]>();
    refreshFindUniqueMock = jest.fn<Promise<RefreshRecord | null>, [unknown]>();
    refreshCreateMock = jest.fn<Promise<{ id: string }>, [unknown]>();
    refreshUpdateMock = jest.fn<Promise<{ id: string }>, [unknown]>();
    refreshUpdateManyMock = jest.fn<Promise<{ count: number }>, [unknown]>();
    jwtSignAsyncMock = jest.fn<Promise<string>, [unknown, unknown]>();
    usersCreateMock = jest.fn<Promise<unknown>, [unknown]>();

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: userFindUniqueMock,
              findUniqueOrThrow: userFindUniqueOrThrowMock,
              update: userUpdateMock,
            },
            refreshToken: {
              findUnique: refreshFindUniqueMock,
              create: refreshCreateMock,
              update: refreshUpdateMock,
              updateMany: refreshUpdateManyMock,
            },
          },
        },
        {
          provide: JwtService,
          useValue: { signAsync: jwtSignAsyncMock },
        },
        {
          provide: UsersService,
          useValue: { create: usersCreateMock },
        },
      ],
    }).compile();

    service = moduleRef.get(AuthService);
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = originalSecret;
    }
  });

  describe('login', () => {
    it('returns accessToken, refreshToken, and deduplicated PublicUser on valid login', async () => {
      const dbUser = makeDbUser();
      userFindUniqueMock.mockResolvedValue(dbUser);
      mockVerify.mockResolvedValue(true);
      jwtSignAsyncMock.mockResolvedValue('jwt-access-1');
      refreshCreateMock.mockResolvedValue({ id: 'rt-1' });

      const before = Date.now();
      const result = await service.login('20240001', 'Passw0rd');

      expect(mockVerify).toHaveBeenCalledWith('$argon2id$hashed', 'Passw0rd');
      expect(jwtSignAsyncMock).toHaveBeenCalledWith(
        { sub: 'u-1', username: 'alice' },
        { secret: 'dev-access-secret-change-me', expiresIn: 900 },
      );

      expect(typeof result.refreshToken).toBe('string');
      expect(result.refreshToken.length).toBeGreaterThan(20);
      expect(refreshCreateMock).toHaveBeenCalledWith({
        data: {
          userId: 'u-1',
          tokenHash: sha256(result.refreshToken),
          expiresAt: expect.any(Date) as Date,
        },
      });
      const createArg = refreshCreateMock.mock.calls[0]?.[0] as {
        data: { expiresAt: Date };
      };
      const deltaMs = createArg.data.expiresAt.getTime() - before;
      expect(deltaMs).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000 - 5000);
      expect(deltaMs).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000 + 5000);

      expect(result.accessToken).toBe('jwt-access-1');
      expect(result.user).toEqual({
        id: 'u-1',
        username: 'alice',
        email: 'alice@example.com',
        studentNo: '20240001',
        phone: '13800000000',
        office: 'A101',
        advisor: 'Prof. Wang',
        researchInterest: 'AI',
        department: { id: 'd-1', name: 'NLP组' },
        status: 'active',
        roles: [
          { code: 'pm', name: '项目经理' },
          { code: 'member', name: '成员' },
        ],
        permissions: ['project.create', 'task.manage', 'doc.read'],
      });
      expect('passwordHash' in result.user).toBe(false);
    });

    it('uses JWT_ACCESS_SECRET env var when configured', async () => {
      process.env.JWT_ACCESS_SECRET = 'prod-secret-xyz';
      userFindUniqueMock.mockResolvedValue(makeDbUser());
      mockVerify.mockResolvedValue(true);
      jwtSignAsyncMock.mockResolvedValue('jwt-prod');
      refreshCreateMock.mockResolvedValue({ id: 'rt-2' });

      await service.login('20240001', 'Passw0rd');

      expect(jwtSignAsyncMock).toHaveBeenCalledWith(
        { sub: 'u-1', username: 'alice' },
        { secret: 'prod-secret-xyz', expiresIn: 900 },
      );
    });

    it('throws UnauthorizedException when user does not exist', async () => {
      userFindUniqueMock.mockResolvedValue(null);

      await expect(service.login('nobody', 'Passw0rd')).rejects.toThrow(
        new UnauthorizedException('学号或密码错误'),
      );
      expect(mockVerify).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException when password verification returns false', async () => {
      userFindUniqueMock.mockResolvedValue(makeDbUser());
      mockVerify.mockResolvedValue(false);

      await expect(service.login('20240001', 'wrong')).rejects.toThrow(
        new UnauthorizedException('学号或密码错误'),
      );
      expect(jwtSignAsyncMock).not.toHaveBeenCalled();
    });

    it('treats argon2.verify rejection as invalid credentials', async () => {
      userFindUniqueMock.mockResolvedValue(makeDbUser());
      mockVerify.mockRejectedValue(new Error('malformed hash'));

      await expect(service.login('20240001', 'Passw0rd')).rejects.toThrow(
        new UnauthorizedException('学号或密码错误'),
      );
    });

    it('throws UnauthorizedException when account is disabled', async () => {
      userFindUniqueMock.mockResolvedValue(makeDbUser({ status: 'disabled' }));
      mockVerify.mockResolvedValue(true);

      await expect(service.login('20240001', 'Passw0rd')).rejects.toThrow(
        new UnauthorizedException('账号已停用'),
      );
      expect(jwtSignAsyncMock).not.toHaveBeenCalled();
      expect(refreshCreateMock).not.toHaveBeenCalled();
    });

    it('allows username login only when the account has no studentNo', async () => {
      const admin = makeDbUser({ username: 'admin', studentNo: null });
      userFindUniqueMock.mockImplementation(async (args: unknown) => {
        const where = (args as { where?: { studentNo?: string; username?: string } }).where;
        if (where?.studentNo === 'admin') return null;
        if (where?.username === 'admin') return admin;
        return null;
      });
      mockVerify.mockResolvedValue(true);
      jwtSignAsyncMock.mockResolvedValue('jwt-admin');
      refreshCreateMock.mockResolvedValue({ id: 'rt-admin' });

      const result = await service.login('admin', 'Passw0rd');
      expect(result.accessToken).toBe('jwt-admin');
      expect(result.user.username).toBe('admin');
      expect(result.user.studentNo).toBeNull();
      expect(jwtSignAsyncMock).toHaveBeenCalledWith(
        { sub: 'u-1', username: 'admin' },
        { secret: 'dev-access-secret-change-me', expiresIn: 900 },
      );
    });

    it('rejects username login when the account already has a studentNo', async () => {
      const member = makeDbUser();
      userFindUniqueMock.mockImplementation(async (args: unknown) => {
        const where = (args as { where?: { studentNo?: string; username?: string } }).where;
        if (where?.studentNo) return null;
        if (where?.username === 'alice') return member;
        return null;
      });

      await expect(service.login('alice', 'Passw0rd')).rejects.toThrow(
        new UnauthorizedException('学号或密码错误'),
      );
      expect(mockVerify).not.toHaveBeenCalled();
      expect(jwtSignAsyncMock).not.toHaveBeenCalled();
    });
  });

  describe('register', () => {
    it('creates user via UsersService and immediately logs in', async () => {
      usersCreateMock.mockResolvedValue({ id: 'u-new' });
      userFindUniqueMock.mockResolvedValue(makeDbUser({ id: 'u-new' }));
      mockVerify.mockResolvedValue(true);
      jwtSignAsyncMock.mockResolvedValue('jwt-reg');
      refreshCreateMock.mockResolvedValue({ id: 'rt-reg' });

      const res = await service.register(
        'alice',
        'alice@example.com',
        '20240001',
        'Passw0rd',
      );

      expect(usersCreateMock).toHaveBeenCalledWith({
        username: 'alice',
        email: 'alice@example.com',
        studentNo: '20240001',
        password: 'Passw0rd',
      });
      expect(res.accessToken).toBe('jwt-reg');
      expect(res.user.id).toBe('u-new');
    });

    it('propagates ConflictException from UsersService.create', async () => {
      usersCreateMock.mockRejectedValue(
        new ConflictException('已存在相同的 username'),
      );

      await expect(
        service.register('alice', 'alice@example.com', '20240001', 'Passw0rd'),
      ).rejects.toThrow(ConflictException);
      expect(userFindUniqueMock).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('rotates valid refresh token and returns new token pair', async () => {
      const raw = 'raw-refresh-token';
      const user = makeDbUser();
      refreshFindUniqueMock.mockResolvedValue({
        id: 'rt-old',
        userId: user.id,
        tokenHash: sha256(raw),
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        user,
      });
      refreshUpdateMock.mockResolvedValue({ id: 'rt-old' });
      jwtSignAsyncMock.mockResolvedValue('jwt-rotated');
      refreshCreateMock.mockResolvedValue({ id: 'rt-new' });

      const res = await service.refresh(raw);

      expect(refreshFindUniqueMock).toHaveBeenCalledWith({
        where: { tokenHash: sha256(raw) },
        include: expect.objectContaining({
          user: expect.any(Object) as unknown,
        }) as unknown,
      });
      expect(refreshUpdateMock).toHaveBeenCalledWith({
        where: { id: 'rt-old' },
        data: { revokedAt: expect.any(Date) as Date },
      });
      expect(refreshCreateMock).toHaveBeenCalledWith({
        data: {
          userId: 'u-1',
          tokenHash: sha256(res.refreshToken),
          expiresAt: expect.any(Date) as Date,
        },
      });
      expect(res.accessToken).toBe('jwt-rotated');
      expect(res.user.id).toBe('u-1');
    });

    it('rejects missing, already-revoked, and expired refresh tokens', async () => {
      const user = makeDbUser();

      refreshFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.refresh('missing')).rejects.toThrow(
        new UnauthorizedException('登录已过期，请重新登录'),
      );

      refreshFindUniqueMock.mockResolvedValueOnce({
        id: 'rt-rev',
        userId: user.id,
        tokenHash: sha256('revoked'),
        revokedAt: new Date(Date.now() - 10_000),
        expiresAt: new Date(Date.now() + 60_000),
        user,
      });
      await expect(service.refresh('revoked')).rejects.toThrow(
        new UnauthorizedException('登录已过期，请重新登录'),
      );

      refreshFindUniqueMock.mockResolvedValueOnce({
        id: 'rt-exp',
        userId: user.id,
        tokenHash: sha256('expired'),
        revokedAt: null,
        expiresAt: new Date(Date.now() - 1000),
        user,
      });
      await expect(service.refresh('expired')).rejects.toThrow(
        new UnauthorizedException('登录已过期，请重新登录'),
      );

      expect(refreshUpdateMock).not.toHaveBeenCalled();
      expect(refreshCreateMock).not.toHaveBeenCalled();
    });

    it('rejects refresh when associated user is disabled without rotating', async () => {
      const user = makeDbUser({ status: 'disabled' });
      refreshFindUniqueMock.mockResolvedValue({
        id: 'rt-dis',
        userId: user.id,
        tokenHash: sha256('tok'),
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        user,
      });

      await expect(service.refresh('tok')).rejects.toThrow(
        new UnauthorizedException('账号已停用'),
      );
      expect(refreshUpdateMock).not.toHaveBeenCalled();
    });

    it('accepts refresh token when expiresAt equals current timestamp', async () => {
      const fixedNow = new Date('2026-06-01T12:00:00.000Z');
      jest.useFakeTimers().setSystemTime(fixedNow);
      try {
        const user = makeDbUser();
        refreshFindUniqueMock.mockResolvedValue({
          id: 'rt-boundary',
          userId: user.id,
          tokenHash: sha256('boundary-tok'),
          revokedAt: null,
          expiresAt: new Date(fixedNow.getTime()),
          user,
        });
        refreshUpdateMock.mockResolvedValue({ id: 'rt-boundary' });
        jwtSignAsyncMock.mockResolvedValue('jwt-boundary');
        refreshCreateMock.mockResolvedValue({ id: 'rt-next' });

        const res = await service.refresh('boundary-tok');

        expect(res.accessToken).toBe('jwt-boundary');
        expect(refreshUpdateMock).toHaveBeenCalledWith({
          where: { id: 'rt-boundary' },
          data: { revokedAt: fixedNow },
        });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('logout', () => {
    it('revokes matching unrevoked refresh token by SHA-256 hash', async () => {
      refreshUpdateManyMock.mockResolvedValue({ count: 1 });

      await expect(service.logout('my-token')).resolves.toBeUndefined();
      expect(refreshUpdateManyMock).toHaveBeenCalledWith({
        where: { tokenHash: sha256('my-token'), revokedAt: null },
        data: { revokedAt: expect.any(Date) as Date },
      });
    });

    it('resolves cleanly even when no matching token exists', async () => {
      refreshUpdateManyMock.mockResolvedValue({ count: 0 });
      await expect(service.logout('unknown')).resolves.toBeUndefined();
    });
  });

  describe('changePassword', () => {
    it('updates password hash and revokes active refresh tokens', async () => {
      userFindUniqueMock.mockResolvedValue(makeDbUser());
      mockVerify.mockResolvedValue(true);
      mockHash.mockResolvedValue('$argon2id$new');
      userUpdateMock.mockResolvedValue(makeDbUser());
      refreshUpdateManyMock.mockResolvedValue({ count: 2 });

      await expect(
        service.changePassword('u-1', 'OldPass1', 'NewPass2'),
      ).resolves.toEqual({ ok: true });

      expect(mockVerify).toHaveBeenCalledWith('$argon2id$hashed', 'OldPass1');
      expect(mockHash).toHaveBeenCalledWith('NewPass2');
      expect(userUpdateMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { passwordHash: '$argon2id$new' },
      });
      expect(refreshUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) as Date },
      });
    });

    it('throws UnauthorizedException when user does not exist', async () => {
      userFindUniqueMock.mockResolvedValue(null);

      await expect(
        service.changePassword('missing', 'OldPass1', 'NewPass2'),
      ).rejects.toThrow(new UnauthorizedException('账号不可用'));
      expect(userUpdateMock).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException when old password is wrong or verify rejects', async () => {
      userFindUniqueMock.mockResolvedValue(makeDbUser());
      mockVerify.mockResolvedValueOnce(false);

      await expect(
        service.changePassword('u-1', 'Wrong1', 'NewPass2'),
      ).rejects.toThrow(new UnauthorizedException('原密码不正确'));

      mockVerify.mockRejectedValueOnce(new Error('bad hash'));
      await expect(
        service.changePassword('u-1', 'OldPass1', 'NewPass2'),
      ).rejects.toThrow(new UnauthorizedException('原密码不正确'));

      expect(userUpdateMock).not.toHaveBeenCalled();
      expect(refreshUpdateManyMock).not.toHaveBeenCalled();
    });
  });

  describe('changeUsername', () => {
    it('renames the user, revokes refresh tokens, and returns a new session', async () => {
      const current = makeDbUser();
      const updated = makeDbUser({ username: '林毅晨' });
      userFindUniqueMock.mockImplementation(async (args: unknown) => {
        const where = (args as { where?: { id?: string; username?: string } }).where;
        if (where?.id === 'u-1') return current;
        if (where?.username === '林毅晨') return null;
        return null;
      });
      userUpdateMock.mockResolvedValue(updated);
      refreshUpdateManyMock.mockResolvedValue({ count: 1 });
      jwtSignAsyncMock.mockResolvedValue('jwt-renamed');
      refreshCreateMock.mockResolvedValue({ id: 'rt-renamed' });

      const result = await service.changeUsername('u-1', '林毅晨');

      expect(userUpdateMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { username: '林毅晨' },
        include: expect.any(Object) as unknown,
      });
      expect(refreshUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: 'u-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) as Date },
      });
      expect(jwtSignAsyncMock).toHaveBeenCalledWith(
        { sub: 'u-1', username: '林毅晨' },
        { secret: 'dev-access-secret-change-me', expiresIn: 900 },
      );
      expect(result.accessToken).toBe('jwt-renamed');
      expect(typeof result.refreshToken).toBe('string');
      expect(result.user.username).toBe('林毅晨');
    });

    it('throws UnauthorizedException when user does not exist', async () => {
      userFindUniqueMock.mockResolvedValue(null);
      await expect(service.changeUsername('missing', '林毅晨')).rejects.toThrow(
        new UnauthorizedException('账号不可用'),
      );
      expect(userUpdateMock).not.toHaveBeenCalled();
    });

    it('rejects when the new username equals the current username', async () => {
      userFindUniqueMock.mockResolvedValue(makeDbUser());
      await expect(service.changeUsername('u-1', 'alice')).rejects.toThrow(
        new BadRequestException('新用户名不能与当前用户名相同'),
      );
      expect(userUpdateMock).not.toHaveBeenCalled();
    });

    it('rejects when the new username is already taken', async () => {
      userFindUniqueMock.mockImplementation(async (args: unknown) => {
        const where = (args as { where?: { id?: string; username?: string } }).where;
        if (where?.id === 'u-1') return makeDbUser();
        if (where?.username === 'taken') return makeDbUser({ id: 'u-2', username: 'taken' });
        return null;
      });
      await expect(service.changeUsername('u-1', 'taken')).rejects.toThrow(
        new ConflictException('已存在相同的用户名'),
      );
      expect(userUpdateMock).not.toHaveBeenCalled();
    });
  });

  describe('me', () => {
    it('returns PublicUser from findUniqueOrThrow', async () => {
      userFindUniqueOrThrowMock.mockResolvedValue(
        makeDbUser({ department: null, studentNo: null }),
      );

      const res = await service.me('u-1');

      expect(userFindUniqueOrThrowMock).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        include: expect.any(Object) as unknown,
      });
      expect(res.id).toBe('u-1');
      expect(res.department).toBeNull();
      expect(res.studentNo).toBeNull();
      expect(res.permissions).toEqual([
        'project.create',
        'task.manage',
        'doc.read',
      ]);
    });

    it('propagates error when findUniqueOrThrow rejects', async () => {
      const notFoundErr = new Error('No User found');
      userFindUniqueOrThrowMock.mockRejectedValue(notFoundErr);

      await expect(service.me('missing-user')).rejects.toThrow(notFoundErr);
    });
  });
});
