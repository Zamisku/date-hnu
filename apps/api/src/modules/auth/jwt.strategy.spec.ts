import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtStrategy } from './jwt.strategy';

interface UserStatusRow {
  id: string;
  username: string;
  status: string;
}

interface AuthOutcome {
  type: 'success' | 'fail' | 'error';
  user?: unknown;
  info?: unknown;
  err?: unknown;
}

function authenticateBearer(
  strategy: JwtStrategy,
  authorization?: string,
): Promise<AuthOutcome> {
  return new Promise((resolve) => {
    const instance = Object.create(strategy) as JwtStrategy;
    instance.success = (user: unknown, info?: unknown) => {
      resolve({ type: 'success', user, info });
    };
    instance.fail = (challenge: unknown) => {
      resolve({ type: 'fail', info: challenge });
    };
    instance.error = (err: unknown) => {
      resolve({ type: 'error', err });
    };
    const req = {
      headers: authorization ? { authorization } : {},
    } as unknown as Request;
    instance.authenticate(req);
  });
}

describe('JwtStrategy', () => {
  let findUniqueMock: jest.Mock<Promise<UserStatusRow | null>, [unknown]>;
  let prismaMock: PrismaService;
  let strategy: JwtStrategy;
  const originalSecret = process.env.JWT_ACCESS_SECRET;

  beforeEach(() => {
    delete process.env.JWT_ACCESS_SECRET;
    findUniqueMock = jest.fn<Promise<UserStatusRow | null>, [unknown]>();
    prismaMock = {
      user: { findUnique: findUniqueMock },
    } as unknown as PrismaService;
    strategy = new JwtStrategy(prismaMock);
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = originalSecret;
    }
  });

  it('returns AuthUser when user exists and status is active', async () => {
    findUniqueMock.mockResolvedValue({
      id: 'u-1',
      username: 'alice',
      status: 'active',
    });

    await expect(
      strategy.validate({ sub: 'u-1', username: 'alice' }),
    ).resolves.toEqual({ id: 'u-1', username: 'alice' });

    expect(findUniqueMock).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      select: { id: true, username: true, status: true },
    });
  });

  it('throws UnauthorizedException when user is not found', async () => {
    findUniqueMock.mockResolvedValue(null);

    await expect(
      strategy.validate({ sub: 'missing', username: 'ghost' }),
    ).rejects.toThrow(new UnauthorizedException('账号不可用'));
  });

  it('throws UnauthorizedException when user is disabled', async () => {
    findUniqueMock.mockResolvedValue({
      id: 'u-2',
      username: 'bob',
      status: 'disabled',
    });

    await expect(
      strategy.validate({ sub: 'u-2', username: 'bob' }),
    ).rejects.toThrow(new UnauthorizedException('账号不可用'));
  });

  it('verifies Bearer JWT signed with default secret and rejects expired/wrong-secret tokens', async () => {
    const jwtService = new JwtService();
    findUniqueMock.mockResolvedValue({
      id: 'u-1',
      username: 'alice',
      status: 'active',
    });

    const validToken = await jwtService.signAsync(
      { sub: 'u-1', username: 'alice' },
      { secret: 'dev-access-secret-change-me', expiresIn: 900 },
    );
    const okResult = await authenticateBearer(strategy, `Bearer ${validToken}`);
    expect(okResult).toEqual({
      type: 'success',
      user: { id: 'u-1', username: 'alice' },
      info: undefined,
    });

    const expiredToken = await jwtService.signAsync(
      { sub: 'u-1', username: 'alice' },
      { secret: 'dev-access-secret-change-me', expiresIn: -10 },
    );
    const expiredResult = await authenticateBearer(
      strategy,
      `Bearer ${expiredToken}`,
    );
    expect(expiredResult.type).toBe('fail');

    const wrongSecretToken = await jwtService.signAsync(
      { sub: 'u-1', username: 'alice' },
      { secret: 'wrong-secret', expiresIn: 900 },
    );
    const wrongResult = await authenticateBearer(
      strategy,
      `Bearer ${wrongSecretToken}`,
    );
    expect(wrongResult.type).toBe('fail');

    const missingHeaderResult = await authenticateBearer(strategy);
    expect(missingHeaderResult.type).toBe('fail');
  });

  it('uses process.env.JWT_ACCESS_SECRET when configured and propagates UnauthorizedException on disabled user', async () => {
    process.env.JWT_ACCESS_SECRET = 'env-secret-override-123';
    const envStrategy = new JwtStrategy(prismaMock);
    const jwtService = new JwtService();

    findUniqueMock.mockResolvedValueOnce({
      id: 'u-1',
      username: 'alice',
      status: 'active',
    });

    const envToken = await jwtService.signAsync(
      { sub: 'u-1', username: 'alice' },
      { secret: 'env-secret-override-123', expiresIn: 900 },
    );
    const okResult = await authenticateBearer(
      envStrategy,
      `Bearer ${envToken}`,
    );
    expect(okResult).toEqual({
      type: 'success',
      user: { id: 'u-1', username: 'alice' },
      info: undefined,
    });

    const fallbackToken = await jwtService.signAsync(
      { sub: 'u-1', username: 'alice' },
      { secret: 'dev-access-secret-change-me', expiresIn: 900 },
    );
    const fallbackResult = await authenticateBearer(
      envStrategy,
      `Bearer ${fallbackToken}`,
    );
    expect(fallbackResult.type).toBe('fail');

    findUniqueMock.mockResolvedValueOnce({
      id: 'u-1',
      username: 'alice',
      status: 'disabled',
    });
    const disabledResult = await authenticateBearer(
      envStrategy,
      `Bearer ${envToken}`,
    );
    expect(disabledResult.type).toBe('error');
    expect(disabledResult.err).toEqual(new UnauthorizedException('账号不可用'));
  });
});
