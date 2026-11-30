import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PersonalTaskStatus } from '@prisma/client';
import { isTaskOverdue } from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PersonalTasksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const rows = await this.prisma.personalTask.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => this.toView(row));
  }

  async create(
    userId: string,
    input: {
      title: string;
      description?: string;
      status?: PersonalTaskStatus;
      dueDate?: Date;
    },
  ) {
    const title = input.title.trim();
    if (!title) throw new BadRequestException('请填写标题');
    const row = await this.prisma.personalTask.create({
      data: {
        ownerId: userId,
        title,
        description: input.description?.trim() ?? '',
        status: input.status ?? 'todo',
        dueDate: input.dueDate,
      },
    });
    return this.toView(row);
  }

  async update(
    id: string,
    userId: string,
    patch: {
      title?: string;
      description?: string;
      status?: PersonalTaskStatus;
      dueDate?: Date | null;
    },
  ) {
    await this.ensureOwner(id, userId);
    const data: {
      title?: string;
      description?: string;
      status?: PersonalTaskStatus;
      dueDate?: Date | null;
    } = {};
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new BadRequestException('请填写标题');
      data.title = title;
    }
    if (patch.description !== undefined)
      data.description = patch.description.trim();
    if (patch.status !== undefined) data.status = patch.status;
    if (patch.dueDate !== undefined) data.dueDate = patch.dueDate;
    const row = await this.prisma.personalTask.update({ where: { id }, data });
    return this.toView(row);
  }

  async remove(id: string, userId: string) {
    await this.ensureOwner(id, userId);
    await this.prisma.personalTask.delete({ where: { id } });
    return { ok: true };
  }

  private async ensureOwner(id: string, userId: string) {
    const row = await this.prisma.personalTask.findFirst({
      where: { id, ownerId: userId },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('任务不存在');
  }

  private toView(row: {
    id: string;
    title: string;
    description: string;
    status: PersonalTaskStatus;
    dueDate: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      dueDate: row.dueDate,
      overdue: isTaskOverdue(row),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
