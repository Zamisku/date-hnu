import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProjectRole, TaskPriority, TaskStatus } from '@prisma/client';
import { calendarDate, isTaskOverdue } from '../../common/progress';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TASK_STATUS_LABEL, describeTransition } from './task-status';

const taskSelect = {
  id: true,
  projectId: true,
  parentId: true,
  milestoneId: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  startDate: true,
  dueDate: true,
  sortOrder: true,
  createdAt: true,
  assignee: { select: { id: true, username: true } },
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId: string) {
    const tasks = await this.prisma.task.findMany({
      where: { projectId },
      select: taskSelect,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return tasks.map((t) => this.present(t));
  }

  async create(
    projectId: string,
    input: {
      title: string;
      description?: string;
      priority?: TaskPriority;
      startDate?: Date;
      dueDate?: Date;
      assigneeId?: string;
      parentId?: string;
      milestoneId?: string;
    },
    operatorId: string,
  ) {
    this.assertDateRange(input.startDate, input.dueDate);
    if (input.assigneeId) await this.ensureMember(projectId, input.assigneeId);
    if (input.parentId) await this.ensureParent(projectId, input.parentId);
    if (input.milestoneId)
      await this.ensureMilestone(projectId, input.milestoneId);
    const task = await this.prisma.task.create({
      data: {
        projectId,
        title: input.title,
        description: input.description ?? '',
        priority: input.priority,
        startDate: input.startDate,
        dueDate: input.dueDate,
        assigneeId: input.assigneeId,
        parentId: input.parentId,
        milestoneId: input.milestoneId,
      },
      select: taskSelect,
    });
    await this.notifyAssigned(task, operatorId);
    const project = await this.projectName(projectId);
    await this.audit.write(
      operatorId,
      'task.create',
      'task',
      task.id,
      `在项目「${project}」创建了任务「${task.title}」`,
    );
    return this.present(task);
  }

  async update(
    taskId: string,
    patch: {
      title?: string;
      description?: string;
      priority?: TaskPriority;
      startDate?: Date | null;
      dueDate?: Date | null;
      assigneeId?: string | null;
      milestoneId?: string | null;
    },
    operatorId: string,
  ) {
    const before = await this.ensureTask(taskId);
    if (patch.startDate !== undefined || patch.dueDate !== undefined) {
      const nextStartDate =
        patch.startDate !== undefined ? patch.startDate : before.startDate;
      const nextDueDate =
        patch.dueDate !== undefined ? patch.dueDate : before.dueDate;
      this.assertDateRange(nextStartDate, nextDueDate);
    }
    if (patch.assigneeId)
      await this.ensureMember(before.projectId, patch.assigneeId);
    if (patch.milestoneId)
      await this.ensureMilestone(before.projectId, patch.milestoneId);
    const task = await this.prisma.task.update({
      where: { id: taskId },
      data: patch,
      select: taskSelect,
    });
    if (patch.assigneeId && patch.assigneeId !== before.assigneeId) {
      await this.notifyAssigned(task, operatorId);
    }
    return this.present(task);
  }

  /**
   * 状态流转。ownerOnly 的边只有项目负责人能走；
   * 其余边允许负责人或任务指派人。
   */
  async transition(taskId: string, to: TaskStatus, operatorId: string) {
    const task = await this.ensureTask(taskId);
    const edge = describeTransition(task.status, to);
    const role = await this.memberRole(task.projectId, operatorId);

    const allowed = edge.ownerOnly
      ? role === 'owner'
      : role === 'owner' || task.assigneeId === operatorId;
    if (!allowed) {
      throw new ForbiddenException(
        edge.ownerOnly
          ? '只有项目负责人可以执行该操作'
          : '只有负责人或任务指派人可以变更状态',
      );
    }
    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { status: to },
      select: taskSelect,
    });
    await this.notifyTransition(task, to, operatorId);
    await this.audit.write(
      operatorId,
      'task.transition',
      'task',
      taskId,
      `将任务「${task.title}」从「${TASK_STATUS_LABEL[task.status]}」改为「${TASK_STATUS_LABEL[to]}」`,
    );
    return this.present(updated);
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

  private present(task: TaskRow) {
    return { ...task, overdue: isTaskOverdue(task) };
  }

  private async notifyAssigned(task: TaskRow, operatorId: string) {
    const assigneeId = task.assignee?.id;
    if (!assigneeId || assigneeId === operatorId) return;
    const project = await this.projectName(task.projectId);
    await this.notifications.notify([
      {
        userId: assigneeId,
        type: 'task.assigned',
        title: `你被指派了任务：${task.title}`,
        body: project,
        link: `/projects/${task.projectId}?task=${task.id}`,
        targetKey: task.id,
      },
    ]);
  }

  private async notifyTransition(
    task: {
      id: string;
      title: string;
      status: TaskStatus;
      projectId: string;
      assigneeId: string | null;
    },
    to: TaskStatus,
    operatorId: string,
  ) {
    const link = `/projects/${task.projectId}?task=${task.id}`;
    if (to === 'review') {
      const owners = await this.prisma.projectMember.findMany({
        where: { projectId: task.projectId, projectRole: 'owner' },
        select: { userId: true },
      });
      await this.notifications.notify(
        owners
          .filter((o) => o.userId !== operatorId)
          .map((o) => ({
            userId: o.userId,
            type: 'task.review',
            title: `任务待验收：${task.title}`,
            link,
            targetKey: task.id,
          })),
      );
      return;
    }
    if (!task.assigneeId || task.assigneeId === operatorId) return;
    if (task.status === 'review' && to === 'doing') {
      await this.notifications.notify([
        {
          userId: task.assigneeId,
          type: 'task.rejected',
          title: `任务被退回：${task.title}`,
          link,
          targetKey: task.id,
        },
      ]);
    } else if (to === 'done') {
      await this.notifications.notify([
        {
          userId: task.assigneeId,
          type: 'task.accepted',
          title: `任务已通过验收：${task.title}`,
          link,
          targetKey: task.id,
        },
      ]);
    }
  }

  private async projectName(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { name: true },
    });
    return project?.name ?? '';
  }

  private async ensureTask(taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    return task;
  }

  private async ensureParent(projectId: string, parentId: string) {
    const parent = await this.prisma.task.findUnique({
      where: { id: parentId },
      select: { projectId: true, parentId: true },
    });
    if (!parent || parent.projectId !== projectId) {
      throw new BadRequestException('父任务不存在或不属于该项目');
    }
    if (parent.parentId) throw new BadRequestException('子任务不能再嵌套');
  }

  private async ensureMilestone(projectId: string, milestoneId: string) {
    const milestone = await this.prisma.milestone.findUnique({
      where: { id: milestoneId },
      select: { projectId: true },
    });
    if (!milestone || milestone.projectId !== projectId) {
      throw new BadRequestException('里程碑不存在或不属于该项目');
    }
  }

  private async ensureMember(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { userId: true },
    });
    if (!member) throw new BadRequestException('指派人不是该项目的成员');
  }

  private async memberRole(
    projectId: string,
    userId: string,
  ): Promise<ProjectRole | null> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { projectRole: true },
    });
    return member?.projectRole ?? null;
  }
}
