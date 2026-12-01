import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  calendarDate,
  isMilestoneOverdue,
  milestonePercent,
} from '../../common/progress';

@Injectable()
export class MilestonesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId: string) {
    const rows = await this.prisma.milestone.findMany({
      where: { projectId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { tasks: { select: { status: true } } },
    });
    return rows.map((m) => this.toView(m));
  }

  async create(
    projectId: string,
    actorId: string,
    input: { name: string; startDate?: Date; dueDate?: Date },
  ) {
    this.assertDateRange(input.startDate, input.dueDate);
    const project = await this.ensureProject(projectId);
    const last = await this.prisma.milestone.aggregate({
      where: { projectId },
      _max: { sortOrder: true },
    });
    const row = await this.prisma.milestone.create({
      data: {
        projectId,
        name: input.name,
        startDate: input.startDate,
        dueDate: input.dueDate,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
      },
      include: { tasks: { select: { status: true } } },
    });
    await this.audit.write(
      actorId,
      'milestone.create',
      'milestone',
      row.id,
      `在项目「${project.name}」创建了里程碑「${row.name}」`,
    );
    return this.toView(row);
  }

  async update(
    id: string,
    actorId: string,
    patch: { name?: string; startDate?: Date | null; dueDate?: Date | null },
  ) {
    const row = await this.ensure(id);
    await this.assertOwner(row.projectId, actorId);
    if (patch.startDate !== undefined || patch.dueDate !== undefined) {
      const nextStartDate =
        patch.startDate !== undefined ? patch.startDate : row.startDate;
      const nextDueDate =
        patch.dueDate !== undefined ? patch.dueDate : row.dueDate;
      this.assertDateRange(nextStartDate, nextDueDate);
    }
    const updated = await this.prisma.milestone.update({
      where: { id },
      data: patch,
      include: { tasks: { select: { status: true } } },
    });
    await this.audit.write(
      actorId,
      'milestone.update',
      'milestone',
      id,
      `修改了项目「${row.project.name}」的里程碑「${updated.name}」`,
    );
    return this.toView(updated);
  }

  async remove(id: string, actorId: string) {
    const row = await this.ensure(id);
    await this.assertOwner(row.projectId, actorId);
    await this.prisma.milestone.delete({ where: { id } });
    await this.audit.write(
      actorId,
      'milestone.delete',
      'milestone',
      id,
      `删除了项目「${row.project.name}」的里程碑「${row.name}」`,
    );
    return { ok: true };
  }

  private assertDateRange(
    startDate: Date | null | undefined,
    dueDate: Date | null | undefined,
  ) {
    if (
      startDate &&
      dueDate &&
      calendarDate(dueDate) < calendarDate(startDate)
    ) {
      throw new BadRequestException('截止日期不能早于开始日期');
    }
  }

  private toView(m: {
    id: string;
    name: string;
    startDate: Date | null;
    dueDate: Date | null;
    sortOrder: number;
    tasks: { status: string }[];
  }) {
    const open = m.tasks.filter((t) => t.status !== 'closed');
    const progress = milestonePercent(m.tasks);
    return {
      id: m.id,
      name: m.name,
      startDate: m.startDate,
      dueDate: m.dueDate,
      sortOrder: m.sortOrder,
      progress,
      overdue: isMilestoneOverdue(m, progress),
      taskCount: open.length,
    };
  }

  private async ensureProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException('项目不存在');
    return project;
  }

  private async ensure(id: string) {
    const row = await this.prisma.milestone.findUnique({
      where: { id },
      include: { project: { select: { id: true, name: true } } },
    });
    if (!row) throw new NotFoundException('里程碑不存在');
    return row;
  }

  private async assertOwner(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { projectRole: true },
    });
    if (!member || member.projectRole !== 'owner') {
      throw new ForbiddenException('只有项目负责人可以管理里程碑');
    }
  }
}
