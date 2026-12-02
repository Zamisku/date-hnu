import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../users/users.service';

const ACCESS_EXPIRES_SECONDS = 15 * 60;
const REFRESH_DAYS = 7;

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  phone: string;
  office: string;
  advisor: string;
  researchInterest: string;
  department: { id: string; name: string } | null;
  status: string;
  roles: { code: string; name: string }[];
  permissions: string[];
}

const userWithRoles = {
  department: { select: { id: true, name: true } },
  roles: {
    select: {
      role: {
        select: {
          code: true,
          name: true,
          permissions: { select: { permission: { select: { code: true } } } },
        },
      },
    },
  },
} as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly users: UsersService,
  ) {}

  /** 公开注册。角色固定为普通成员，成功后直接签发登录令牌。 */
  async register(
    username: string,
    email: string,
    studentNo: string,
    password: string,
  ) {
    await this.users.create({ username, email, studentNo, password });
    return this.login(studentNo, password);
  }

  /**
   * 使用学号登录。无学号的账号（如种子管理员 admin）仍可用用户名登录。
   * 已绑定学号的账号不能再用用户名登录，避免泄露账号是否存在。
   */
  async login(identifier: string, password: string) {
    const user = await this.findLoginUser(identifier);
    const ok = user
      ? await argon2.verify(user.passwordHash, password).catch(() => false)
      : false;
    if (!user || !ok) throw new UnauthorizedException('学号或密码错误');
    if (user.status !== 'active') throw new UnauthorizedException('账号已停用');

    return {
      accessToken: await this.signAccess(user.id, user.username),
      refreshToken: await this.issueRefresh(user.id),
      user: this.toPublic(user),
    };
  }

  /** 轮换：旧 refresh token 作废，签发新的一对 */
  async refresh(rawToken: string) {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hash(rawToken) },
      include: { user: { include: userWithRoles } },
    });
    if (!record || record.revokedAt || record.expiresAt < new Date()) {
      throw new UnauthorizedException('登录已过期，请重新登录');
    }
    if (record.user.status !== 'active')
      throw new UnauthorizedException('账号已停用');

    await this.prisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date() },
    });
    return {
      accessToken: await this.signAccess(record.user.id, record.user.username),
      refreshToken: await this.issueRefresh(record.user.id),
      user: this.toPublic(record.user),
    };
  }

  async logout(rawToken: string) {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: this.hash(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('账号不可用');
    const ok = await argon2
      .verify(user.passwordHash, oldPassword)
      .catch(() => false);
    if (!ok) throw new UnauthorizedException('原密码不正确');
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await argon2.hash(newPassword) },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }

  async changeUsername(userId: string, username: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: userWithRoles,
    });
    if (!user) throw new UnauthorizedException('账号不可用');
    if (user.username === username) {
      throw new BadRequestException('新用户名不能与当前用户名相同');
    }
    const taken = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });
    if (taken) throw new ConflictException('已存在相同的用户名');

    try {
      const updated = await this.prisma.user.update({
        where: { id: userId },
        data: { username },
        include: userWithRoles,
      });
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return {
        accessToken: await this.signAccess(updated.id, updated.username),
        refreshToken: await this.issueRefresh(updated.id),
        user: this.toPublic(updated),
      };
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException('已存在相同的用户名');
      }
      throw e;
    }
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userWithRoles,
    });
    return this.toPublic(user);
  }

  private async findLoginUser(identifier: string) {
    const byStudentNo = await this.prisma.user.findUnique({
      where: { studentNo: identifier },
      include: userWithRoles,
    });
    if (byStudentNo) return byStudentNo;

    const byUsername = await this.prisma.user.findUnique({
      where: { username: identifier },
      include: userWithRoles,
    });
    // 仅允许尚未绑定学号的账号走用户名兼容登录（种子管理员、后台创建但未填学号的用户）
    if (byUsername && byUsername.studentNo == null) return byUsername;
    return null;
  }

  private signAccess(userId: string, username: string) {
    return this.jwt.signAsync(
      { sub: userId, username },
      {
        secret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me',
        expiresIn: ACCESS_EXPIRES_SECONDS,
      },
    );
  }

  private async issueRefresh(userId: string) {
    const raw = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + REFRESH_DAYS * 24 * 60 * 60 * 1000);
    await this.prisma.refreshToken.create({
      data: { userId, tokenHash: this.hash(raw), expiresAt },
    });
    return raw;
  }

  private hash(raw: string) {
    return createHash('sha256').update(raw).digest('hex');
  }

  private toPublic(user: {
    id: string;
    username: string;
    email: string;
    studentNo: string | null;
    phone: string;
    office: string;
    advisor: string;
    researchInterest: string;
    department: { id: string; name: string } | null;
    status: string;
    roles: {
      role: {
        code: string;
        name: string;
        permissions: { permission: { code: string } }[];
      };
    }[];
  }): PublicUser {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      studentNo: user.studentNo,
      phone: user.phone,
      office: user.office,
      advisor: user.advisor,
      researchInterest: user.researchInterest,
      department: user.department,
      status: user.status,
      roles: user.roles.map((r) => ({ code: r.role.code, name: r.role.name })),
      permissions: [
        ...new Set(
          user.roles.flatMap((r) =>
            r.role.permissions.map((p) => p.permission.code),
          ),
        ),
      ],
    };
  }
}
