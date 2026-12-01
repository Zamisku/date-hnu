import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';

const userSelect = {
  id: true,
  username: true,
  email: true,
  studentNo: true,
  status: true,
  departmentId: true,
  createdAt: true,
  department: { select: { id: true, name: true } },
  roles: { select: { role: { select: { code: true, name: true } } } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async list() {
    const users = await this.prisma.user.findMany({
      select: userSelect,
      orderBy: { createdAt: 'asc' },
    });
    return users.map((u) => this.toView(u));
  }

  picker(q: string) {
    const keyword = q.trim();
    return this.prisma.user.findMany({
      where: {
        status: 'active',
        ...(keyword
          ? {
              OR: [
                { username: { contains: keyword, mode: 'insensitive' } },
                { email: { contains: keyword, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: { id: true, username: true, email: true },
      orderBy: { username: 'asc' },
      take: 50,
    });
  }

  updateProfile(
    id: string,
    patch: {
      phone?: string;
      office?: string;
      advisor?: string;
      researchInterest?: string;
    },
  ) {
    return this.prisma.user.update({
      where: { id },
      data: patch,
      select: {
        id: true,
        phone: true,
        office: true,
        advisor: true,
        researchInterest: true,
      },
    });
  }

  async create(input: {
    username: string;
    email: string;
    password: string;
    studentNo?: string;
    roleCodes?: string[];
    departmentId?: string;
  }) {
    const roles = await this.resolveRoles(input.roleCodes ?? ['user']);
    try {
      const user = await this.prisma.user.create({
        data: {
          username: input.username,
          email: input.email,
          studentNo: input.studentNo,
          passwordHash: await argon2.hash(input.password),
          departmentId: input.departmentId,
          roles: { create: roles.map((r) => ({ roleId: r.id })) },
        },
        select: userSelect,
      });
      return this.toView(user);
    } catch (e) {
      this.rethrowUnique(e);
    }
  }

  async update(
    id: string,
    operatorId: string,
    patch: {
      email?: string;
      status?: UserStatus;
      departmentId?: string | null;
    },
  ) {
    const before = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, username: true, status: true },
    });
    if (!before) throw new NotFoundException('用户不存在');
    if (patch.status === 'disabled' && id === operatorId) {
      throw new BadRequestException('不能停用自己的账号');
    }
    try {
      const user = await this.prisma.user.update({
        where: { id },
        data: patch,
        select: userSelect,
      });
      if (patch.status && patch.status !== before.status) {
        const verb = patch.status === 'disabled' ? '停用' : '启用';
        await this.audit.write(
          operatorId,
          'user.status',
          'user',
          id,
          `${verb}了用户 ${before.username}`,
        );
      }
      if (patch.status === 'disabled') {
        await this.prisma.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        this.realtime?.disconnectUser(id);
      }
      return this.toView(user);
    } catch (e) {
      this.rethrowUnique(e);
    }
  }

  /** 软删除：置为 disabled 并作废 refresh token */
  async disable(id: string, operatorId: string) {
    return this.update(id, operatorId, { status: 'disabled' });
  }

  async resetPassword(id: string, password: string) {
    await this.ensureExists(id);
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash: await argon2.hash(password) },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }

  /** 整体替换用户角色；禁止移除自己的 admin 角色 */
  async setRoles(id: string, operatorId: string, roleCodes: string[]) {
    await this.ensureExists(id);
    const roles = await this.resolveRoles(roleCodes);
    if (id === operatorId && !roles.some((r) => r.code === 'admin')) {
      throw new BadRequestException('不能移除自己的超级管理员角色');
    }
    const target = await this.prisma.user.findUnique({
      where: { id },
      select: { username: true },
    });
    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({ where: { userId: id } }),
      this.prisma.userRole.createMany({
        data: roles.map((r) => ({ userId: id, roleId: r.id })),
      }),
    ]);
    await this.audit.write(
      operatorId,
      'user.roles',
      'user',
      id,
      `将用户 ${target?.username ?? ''} 的角色调整为${roles.map((r) => r.name).join('、')}`,
    );
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: userSelect,
    });
    return this.toView(user);
  }

  private async resolveRoles(codes: string[]) {
    if (codes.length === 0) throw new BadRequestException('至少指定一个角色');
    const roles = await this.prisma.role.findMany({
      where: { code: { in: codes } },
    });
    if (roles.length !== codes.length) {
      const found = new Set(roles.map((r) => r.code));
      throw new BadRequestException(
        '不存在的角色：' + codes.filter((c) => !found.has(c)).join(', '),
      );
    }
    return roles;
  }

  private async ensureExists(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('用户不存在');
  }

  private rethrowUnique(e: unknown): never {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002'
    ) {
      const fields = (e.meta?.target as string[] | undefined)?.join(', ') ?? '';
      throw new ConflictException(`已存在相同的 ${fields || '用户名或邮箱'}`);
    }
    throw e;
  }

  private toView(u: UserRow) {
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      studentNo: u.studentNo,
      status: u.status,
      department: u.department,
      roles: u.roles.map((r) => r.role),
      createdAt: u.createdAt,
    };
  }
}
