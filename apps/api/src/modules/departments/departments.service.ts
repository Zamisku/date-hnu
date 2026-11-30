import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class DepartmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.department.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        parentId: true,
        _count: { select: { users: true } },
      },
    });
  }

  async create(actorId: string, input: { name: string; parentId?: string }) {
    if (input.parentId) await this.ensure(input.parentId);
    try {
      const row = await this.prisma.department.create({
        data: { name: input.name, parentId: input.parentId },
        select: { id: true, name: true, parentId: true },
      });
      await this.audit.write(
        actorId,
        'department.create',
        'department',
        row.id,
        `创建了部门「${row.name}」`,
      );
      return row;
    } catch (e) {
      this.rethrowUnique(e);
    }
  }

  async remove(id: string) {
    await this.ensure(id);
    const users = await this.prisma.user.count({ where: { departmentId: id } });
    if (users > 0) throw new BadRequestException('该部门下还有成员，不能删除');
    const children = await this.prisma.department.count({
      where: { parentId: id },
    });
    if (children > 0) throw new BadRequestException('请先删除下级部门');
    await this.prisma.department.delete({ where: { id } });
    return { ok: true };
  }

  private async ensure(id: string) {
    const row = await this.prisma.department.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('部门不存在');
    return row;
  }

  private rethrowUnique(e: unknown): never {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002'
    ) {
      throw new BadRequestException('已有同名部门');
    }
    throw e;
  }
}
